// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { ProjectId } from "@loft/domain/Project";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";

import { EndedTurnStore } from "../src/outside/EndedTurnStore.ts";
import { EndedTurnStoreLive } from "../src/outside/EndedTurnStoreLive.ts";
import { endedTurnStoreContract, TurnGround } from "./support/contracts/endedTurnStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { projectRow } from "./support/loft/threadRow.ts";

const asThreads = rows(Schema.Struct({ id: ThreadId, projectId: ProjectId }));
const asBranches = rows(Schema.Struct({ id: BranchId }));

const Ground = Layer.effect(
  TurnGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    thread: (parent) =>
      Effect.flatMap(parent === undefined ? projectRow(sql) : Effect.succeed(parent.projectId), (projectId) =>
        Effect.flatMap(now, (time) =>
          sql`
            INSERT INTO threads (project_id, title, model, parent_id, parent_call_id, created_at, updated_at)
            VALUES (${projectId}, 'Tides', 'demo/echo', ${parent?.id ?? null}::uuid, ${parent === undefined ? null : "call"}, ${time}, ${time})
            RETURNING id::text, project_id::text AS "projectId"
          `.pipe(asThreads, inserted, query),
        ),
      ),
    branch: Effect.fnUntraced(function* ({ id: threadId }, turns) {
      const time = yield* now;
      const { id } = yield* sql`
        INSERT INTO branches (thread_id, is_current, created_at, shown_at) VALUES (${threadId}, false, ${time}, ${time}) RETURNING id::text
      `.pipe(asBranches, inserted, query);
      for (const [index, { first, state, ago }] of turns.entries()) {
        yield* query(sql`
          INSERT INTO turns (branch_id, ordinal, first_position, state, ended_at, started_at)
          VALUES (${id}, ${index + 1}, ${first}, ${state},
            ${yield* now} - ${ago ?? null}::float8 * interval '1 millisecond', ${time})
        `);
      }
      return id;
    }),
  })),
);

endedTurnStoreContract(Layer.provide(Layer.merge(EndedTurnStoreLive, Ground), MigratedDatabase));

it.live("pages turns with identical ended_at timestamps without skipping or repeating across cursors", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* EndedTurnStore;
    const projectId = yield* projectRow(sql);
    const time = yield* now;
    const t1 = yield* sql`
      INSERT INTO threads (project_id, title, model, created_at, updated_at)
      VALUES (${projectId}, 'One', 'demo/echo', ${time}, ${time}) RETURNING id::text, project_id::text AS "projectId"
    `.pipe(asThreads, inserted, query);
    const t2 = yield* sql`
      INSERT INTO threads (project_id, title, model, created_at, updated_at)
      VALUES (${projectId}, 'Two', 'demo/echo', ${time}, ${time}) RETURNING id::text, project_id::text AS "projectId"
    `.pipe(asThreads, inserted, query);
    const b1 = yield* sql`
      INSERT INTO branches (thread_id, is_current, created_at, shown_at)
      VALUES (${t1.id}, true, ${time}, ${time}) RETURNING id::text
    `.pipe(asBranches, inserted, query);
    const b2 = yield* sql`
      INSERT INTO branches (thread_id, is_current, created_at, shown_at)
      VALUES (${t2.id}, true, ${time}, ${time}) RETURNING id::text
    `.pipe(asBranches, inserted, query);
    const sameEndedAt = "2025-01-01T00:00:00.123456Z";
    yield* sql`
      INSERT INTO turns (branch_id, ordinal, first_position, state, ended_at, started_at) VALUES
        (${b1.id}, 1, 1, 'done', ${sameEndedAt}::timestamptz, ${sameEndedAt}::timestamptz),
        (${b1.id}, 2, 5, 'done', ${sameEndedAt}::timestamptz, ${sameEndedAt}::timestamptz),
        (${b2.id}, 1, 1, 'failed', ${sameEndedAt}::timestamptz, ${sameEndedAt}::timestamptz)
    `;

    const all = yield* store.after({ projectIds: [projectId], onlyFailed: false }, { at: "0", key: "" }, 10, 0);
    expect(all).toHaveLength(3);
    expect(new Set(all.map(({ at }) => at)).size).toBe(1);

    const paged = [];
    let cursor = { at: "0", key: "" };
    for (;;) {
      const [one] = yield* store.after({ projectIds: [projectId], onlyFailed: false }, cursor, 1, 0);
      if (one === undefined) {
        break;
      }
      paged.push(one);
      cursor = { at: one.at, key: one.key };
    }
    expect(paged).toEqual(all);
  }).pipe(Effect.provide(Layer.provideMerge(EndedTurnStoreLive, MigratedDatabase))),
);
