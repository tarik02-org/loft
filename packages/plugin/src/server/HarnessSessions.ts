import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { HarnessKindId } from "@loft/domain/Harness";
import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import { hasNothingLeft, nothingLeft } from "@loft/domain/providerWords";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Harnesses } from "./Harnesses.ts";
import type { HarnessPlace } from "./Harnesses.ts";

/** Why nobody can work with an account now, for a person. */
export class Unreached extends Schema.TaggedError<Unreached>()("Unreached", { reason: Schema.String }) {
  override get message(): string {
    return this.reason;
  }
}

export const away = ({ message }: Pick<EnvironmentUnavailable, "message">): Unreached =>
  new Unreached({ reason: message });

/** Finds accounts of one harness kind, and where their programs run. */
export const makeHarnessPlaces = Effect.fnUntraced(function* (kind: HarnessKindId) {
  const { there } = yield* Harnesses;
  const named = (harness: string) =>
    Effect.map(there, (all) => all.find((one) => one.name === harness && one.kind === kind));
  const placed = Effect.fnUntraced(function* (harness: string): Effect.fn.Return<HarnessPlace, Unreached> {
    const one = yield* named(harness);
    if (one === undefined || one.environment === null) {
      return yield* new Unreached({ reason: `The server of ${harness} no longer exists.` });
    }
    const { environment, folder, program, version, given } = one;
    return { environment, folder, program, version, given };
  });
  const keeperOf = (model: ModelId) => Effect.map(named(partsOf(model).provider), (one) => one?.name);
  return { named, placed, keeperOf };
});

export const change = <E>(statement: Effect.Effect<unknown, E>): Effect.Effect<void> =>
  Effect.asVoid(Effect.orDie(statement));

/** Common session-table operations (`sessions (id, harness, seed)`). */
export const makeSessionBase = Effect.fnUntraced(function* (schema: string, id: string) {
  const sql = yield* SqlClient.SqlClient;
  const sessions = sql(`${schema}.sessions`);
  return {
    begin: (seed: string | undefined) =>
      change(sql`INSERT INTO ${sessions} (id, seed) VALUES (${id}, ${seed ?? null}) ON CONFLICT DO NOTHING`),
    livesIn: (harness: string | undefined) =>
      change(sql`UPDATE ${sessions} SET harness = ${harness ?? null} WHERE id = ${id}`),
    forget: change(sql`DELETE FROM ${sessions} WHERE id = ${id}`),
  };
});

/** Session and message-outbox operations for harnesses with `sessions.there` and `messages.has_failed`. */
export const makeOutboxRows = Effect.fnUntraced(function* (schema: string, id: string) {
  const sql = yield* SqlClient.SqlClient;
  const base = yield* makeSessionBase(schema, id);
  const sessions = sql(`${schema}.sessions`);
  const messages = sql(`${schema}.messages`);
  return {
    ...base,
    named: (there: string) => change(sql`UPDATE ${sessions} SET there = ${there} WHERE id = ${id}`),
    done: (ids: ReadonlyArray<string>) =>
      change(sql`
        WITH begun AS (UPDATE ${sessions} SET seed = NULL WHERE id = ${id})
        UPDATE ${messages} SET content = NULL
        WHERE session_id = ${id} AND n <= (
          SELECT max(n) FROM ${messages} WHERE session_id = ${id} AND id = ANY(${ids}::text[])
        )
      `),
    fail: (ids: ReadonlyArray<string>) =>
      change(sql`UPDATE ${messages} SET has_failed = true WHERE session_id = ${id} AND id = ANY(${ids}::text[])`),
    giveBack: (ids: ReadonlyArray<string>) =>
      change(sql`DELETE FROM ${messages} WHERE session_id = ${id} AND id = ANY(${ids}::text[])`),
  };
});

export const PROVIDERS_PLACE = "in Settings, under Providers";
export const AGENT_BROKE = "The agent broke.";

export const signInRefused = (service: string, program: string, host: string) =>
  ({
    reason: `${service} does not accept the sign-in of ${program} on ${host}. How to sign in is ${PROVIDERS_PLACE}.`,
    isUnable: true,
  }) as const;

export const accountLimitReached = (message: string, resetsAt?: number) =>
  ({
    reason: `The limit of the account is reached: ${message}`,
    isUnable: true,
    ...(resetsAt === undefined ? {} : { limit: { resetsAt } }),
  }) as const;

export const serviceRefused = (message: string, prefix: string, unable: boolean) => ({
  reason: hasNothingLeft(message) ? nothingLeft(message) : `${prefix}: ${message}`,
  ...(unable || hasNothingLeft(message) ? ({ isUnable: true } as const) : {}),
});
