import { ask, millisOf, rows, uuids } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { isAwake, MachineRecords } from "../environments/MachineRecords.ts";
import { Projects } from "../projects/Projects.ts";
import type { MachineHolds } from "./machineHolds.ts";
import type { MachineKeeper } from "./machineKeeper.ts";
import { AFRESH } from "./machineSteps.ts";
import { restOf } from "./retention.ts";

const asCandidates = rows(Schema.Struct({ id: EnvironmentId, lastActiveAt: Schema.Finite }));

export const makeRestOnSettle = Effect.fn("makeRestOnSettle")(function* (
  holds: MachineHolds,
  stir: MachineKeeper["stir"],
) {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* Projects;
  const providers = yield* EnvironmentProviders;
  const records = yield* MachineRecords;
  const uses = new Set<Effect.Effect<ReadonlyArray<EnvironmentId>>>();

  const rest = Effect.gen(function* () {
    const ids = yield* projects.nextSettlement;
    const candidates = yield* sql`
      WITH attached AS (
        SELECT environment_id, project_id FROM project_environments
        UNION
        SELECT e.id, t.project_id FROM thread_equipment a JOIN threads t ON t.id = a.thread_id
        JOIN environments e ON a.ref = 'env/' || e.name AND e.removed_at IS NULL WHERE a.is_here
      )
      SELECT m.environment_id::text AS id, ${millisOf(sql, "m.last_active_at")} AS "lastActiveAt"
      FROM machines m JOIN attached a ON a.environment_id = m.environment_id
      JOIN projects p ON p.id = a.project_id AND p.deleted_at IS NULL
      LEFT JOIN threads t ON t.project_id = p.id
      WHERE m.state = 'hot' AND m.wanted = 'hot'
        AND NOT EXISTS (SELECT 1 FROM terminals c WHERE c.environment_id = m.environment_id AND c.state = 'running')
      GROUP BY m.environment_id, m.last_active_at
      HAVING bool_or(p.id = ANY(${uuids(ids)}::text[]::uuid[]))
        AND bool_and(p.settled IS TRUE OR t.parent_id IS NOT NULL OR t.closed_at IS NOT NULL)
        AND bool_and(t.state IS DISTINCT FROM 'running' AND t.queued_at IS NULL)
    `.pipe(asCandidates, ask);
    if (candidates.length === 0) {
      return;
    }
    const busy = new Set((yield* Effect.all([...uses])).flat());
    const known = new Map((yield* providers.all).map((provider) => [provider.id, provider]));
    const now = yield* Clock.currentTimeMillis;
    for (const { id, lastActiveAt } of candidates) {
      if (busy.has(id)) {
        continue;
      }
      const changed = yield* records.change(id, (latest) => {
        const provider = known.get(latest.spec.provider);
        return provider !== undefined &&
          provider.away === undefined &&
          isAwake(latest) &&
          latest.queued === null &&
          latest.renewing === null &&
          latest.lastActiveAt <= lastActiveAt &&
          (latest.heldUntil ?? 0) <= now &&
          !holds.isInUse(id, now)
          ? { ...AFRESH, wanted: restOf(provider.can) }
          : undefined;
      });
      if (changed) {
        yield* stir;
      }
    }
  });
  yield* rest.pipe(
    Effect.catchDefect((defect) => Effect.logError("Sandboxes were not put to sleep on settle", { defect })),
    Effect.forever,
    Effect.forkScoped,
  );

  return (inUse: Effect.Effect<ReadonlyArray<EnvironmentId>>) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        uses.add(inUse);
      }),
      () =>
        Effect.sync(() => {
          uses.delete(inUse);
        }),
    );
});
