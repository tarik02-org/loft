import type { PluginId } from "@loft/domain/Plugin";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { oneAtATime } from "./oneAtATime.ts";
import { millisOf, rows } from "./Store.ts";
import { now } from "./time.ts";

export const UpgradeKind = Schema.Literals(["upgrade", "cleanup"]);
export type UpgradeKind = typeof UpgradeKind.Type;

/** One-shot startup task tracked in `applied_upgrades`. */
export interface UpgradeTask<E = never, R = never> {
  /** Unique name within its namespace. */
  readonly name: string;
  /** `upgrade` runs once on startup; `cleanup` runs once only when no other server uses the database. */
  readonly kind: UpgradeKind;
  /** Work to perform once. Must be safe to retry if interrupted before commit. */
  readonly run: Effect.Effect<void, E, R>;
}

export type UpgradeNamespace = { readonly _tag: "Core" } | { readonly _tag: "Plugin"; readonly id: PluginId };

export const upgradeId = (namespace: UpgradeNamespace, name: string): string =>
  namespace._tag === "Core" ? `core:${name}` : `plugin:${namespace.id}:${name}`;

export class DuplicateUpgrade extends Schema.TaggedError<DuplicateUpgrade>()("DuplicateUpgrade", {
  id: Schema.String,
}) {
  override get message(): string {
    return `Upgrade ${this.id} is registered more than once`;
  }
}

export interface AppliedUpgrade {
  readonly id: string;
  readonly kind: UpgradeKind;
  readonly appliedAt: number;
}

export interface RunUpgradesOptions {
  /** Whether no other server works on the database. Required before running `cleanup` tasks. */
  readonly isAlone?: Effect.Effect<boolean, SqlError.SqlError, SqlClient.SqlClient>;
}

export interface RunUpgradesResult {
  readonly applied: ReadonlyArray<string>;
  readonly skippedAlreadyApplied: ReadonlyArray<string>;
  readonly deferredNotAlone: ReadonlyArray<string>;
}

const asIds = rows(Schema.Struct({ id: Schema.String }));
const asApplied = rows(Schema.Struct({ id: Schema.String, kind: UpgradeKind, appliedAt: Schema.Finite }));

/** Lists all recorded rows from `applied_upgrades`, ordered by completion time then ID. */
export const listAppliedUpgrades: Effect.Effect<
  ReadonlyArray<AppliedUpgrade>,
  SqlError.SqlError,
  SqlClient.SqlClient
> = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  sql`
    SELECT id, kind, ${millisOf(sql, "applied_at")} AS "appliedAt"
    FROM applied_upgrades
    ORDER BY applied_at, id
  `.pipe(asApplied),
);

/**
 * Runs one-shot upgrade and cleanup tasks that are not yet recorded in `applied_upgrades`.
 *
 * - Already-applied tasks are skipped via a single upfront lookup without locking or rescanning tables.
 * - `cleanup` tasks are skipped (not recorded, not failed) while another server is active (`!isAlone`).
 * - Each pending task runs under an advisory transaction lock and records its completion atomically.
 */
export const runUpgrades = Effect.fn("runUpgrades")(function* <E, R>(
  namespace: UpgradeNamespace,
  tasks: ReadonlyArray<UpgradeTask<E, R>>,
  options: RunUpgradesOptions = {},
): Effect.fn.Return<RunUpgradesResult, E | DuplicateUpgrade | SqlError.SqlError, R | SqlClient.SqlClient> {
  if (tasks.length === 0) {
    return { applied: [], skippedAlreadyApplied: [], deferredNotAlone: [] };
  }

  const keyed = tasks.map((task) => ({ id: upgradeId(namespace, task.name), task }));
  const seen = new Set<string>();
  for (const { id } of keyed) {
    if (seen.has(id)) {
      return yield* new DuplicateUpgrade({ id });
    }
    seen.add(id);
  }

  const sql = yield* SqlClient.SqlClient;
  const isAlone = options.isAlone ?? Effect.succeed(true);
  const ids = keyed.map(({ id }) => id);
  const already = new Set(
    (yield* sql`SELECT id FROM applied_upgrades WHERE id = ANY(${ids}::text[])`.pipe(asIds)).map(({ id }) => id),
  );

  const applied: Array<string> = [];
  const skippedAlreadyApplied: Array<string> = [];
  const deferredNotAlone: Array<string> = [];

  for (const { id, task } of keyed) {
    if (already.has(id)) {
      skippedAlreadyApplied.push(id);
      continue;
    }

    if (task.kind === "cleanup" && !(yield* isAlone)) {
      deferredNotAlone.push(id);
      continue;
    }

    const outcome = yield* Effect.gen(function* () {
      const existing = yield* sql`SELECT id FROM applied_upgrades WHERE id = ${id}`.pipe(asIds);
      if (existing.length > 0) {
        return "skipped" as const;
      }

      if (task.kind === "cleanup" && !(yield* isAlone)) {
        return "deferred" as const;
      }

      yield* task.run.pipe(Effect.withSpan(`Upgrade ${id}`));

      const time = yield* now;
      yield* sql`
        INSERT INTO applied_upgrades (id, kind, applied_at)
        VALUES (${id}, ${task.kind}, ${time})
      `;

      return "applied" as const;
    }).pipe(oneAtATime(`applied_upgrade:${id}`));

    if (outcome === "applied") {
      applied.push(id);
    } else if (outcome === "skipped") {
      skippedAlreadyApplied.push(id);
    } else {
      deferredNotAlone.push(id);
    }
  }

  return { applied, skippedAlreadyApplied, deferredNotAlone };
});
