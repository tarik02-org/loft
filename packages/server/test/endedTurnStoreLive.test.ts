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
