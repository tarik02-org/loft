import { makeFitting, millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { ComputerRules, ComputerTicket } from "@loft/domain/Computer";
import { EnvironmentId } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { ComputerRecord, ComputerStore } from "./ComputerStore.ts";

const asRecords = rows(ComputerRecord);
const asIds = rows(Schema.Struct({ id: EnvironmentId }));
const encodeRules = Schema.encodeEffect(Schema.fromJsonString(ComputerRules));
const encodeTickets = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(ComputerTicket)));

export const makeComputerStore = Effect.fn("makeComputerStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting)("computers", ComputerRecord, "key");
  const records = (condition: Statement.Fragment) => sql`
    SELECT key, environment_id::text AS "environmentId", system, arch, ${millisOf(sql, "seen_at")} AS "seenAt",
      paused, trouble, rules, tickets, version, updates, ${millisOf(sql, "update_asked_at")} AS "updateAskedAt",
      update_problem AS "updateProblem", left_at IS NOT NULL AS "hasLeft"
    FROM computers WHERE ${condition} ORDER BY key
  `;
  const one = (condition: Statement.Fragment) => Effect.map(asRecords(records(condition)), ([record]) => record);

  return ComputerStore.of({
    all: asRecords(records(sql`true`)),
    present: fitting(records(sql`environment_id IS NOT NULL`)),
    byKey: (key) => one(sql`key = ${key}`),
    get: (id) => one(sql`environment_id = ${uuid(id)}`),
    still: Effect.fnUntraced(function* (ids) {
      const found = yield* asIds(sql`
        SELECT environment_id::text AS id FROM computers WHERE environment_id = ANY(${uuids(ids)}::text[]::uuid[])
      `);
      return new Set(found.map(({ id }) => id));
    }),
    add: ({ key, environmentId, system, arch }) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(sql`
          INSERT INTO computers (key, environment_id, system, arch, seen_at)
          VALUES (${key}, ${environmentId}, ${system}, ${arch}, ${time})
        `),
      ),
    renew: Effect.fnUntraced(function* (key, next) {
      yield* sql`
        UPDATE computers SET key = ${next}
        WHERE key = ${key} AND NOT EXISTS (SELECT 1 FROM computers WHERE key = ${next})
      `;
      return (yield* one(sql`key = ${next}`)) !== undefined;
    }),
    say: Effect.fnUntraced(function* (key, { paused, trouble, rules, tickets }) {
      const json = rules === null ? null : yield* Effect.orDie(encodeRules(rules));
      const given = yield* Effect.orDie(encodeTickets(tickets));
      yield* sql`
        UPDATE computers SET paused = ${paused}, trouble = ${trouble}, rules = ${json}::text::jsonb,
          tickets = ${given}::text::jsonb, seen_at = ${yield* now}
        WHERE key = ${key}
      `;
    }),
    runs: (key, { version, updates, notUpdated = null }) =>
      Effect.asVoid(sql`
        UPDATE computers SET version = ${version}, updates = ${updates},
          update_asked_at = CASE WHEN version = ${version} AND ${notUpdated}::text IS NULL THEN update_asked_at END,
          update_problem = coalesce(${notUpdated}, CASE WHEN version = ${version} THEN update_problem END)
        WHERE key = ${key}
      `),
    askUpdate: (id) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(sql`
          UPDATE computers SET update_asked_at = ${time}, update_problem = NULL WHERE environment_id = ${uuid(id)}
        `),
      ),
    notUpdated: (key, problem) =>
      Effect.asVoid(sql`UPDATE computers SET update_asked_at = NULL, update_problem = ${problem} WHERE key = ${key}`),
    seen: (key) =>
      Effect.flatMap(now, (time) => Effect.asVoid(sql`UPDATE computers SET seen_at = ${time} WHERE key = ${key}`)),
    leave: (key) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(sql`UPDATE computers SET left_at = ${time}, seen_at = ${time} WHERE key = ${key}`),
      ),
  });
});

export const ComputerStoreLive = Layer.effect(ComputerStore, makeComputerStore());
