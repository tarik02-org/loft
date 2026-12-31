// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { EngineId, EngineSessionId } from "@loft/domain/Engine";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ContextStore } from "../src/context/ContextStore.ts";
import { ContextStoreLive } from "../src/context/ContextStoreLive.ts";
import { ContextGround, contextStoreContract } from "./support/contracts/contextStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const threadRows = rows(Schema.Struct({ id: ThreadId, branchId: BranchId }));
const sessionRows = rows(Schema.Struct({ id: EngineSessionId }));
const positionRows = rows(Schema.Struct({ position: Schema.Int }));

const Ground = Layer.effect(
  ContextGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    thread: Effect.flatMap(now, (time) =>
      sql`
        WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id),
          thread AS (
            INSERT INTO threads (project_id, title, model, created_at, updated_at) SELECT id, 'Tides', 'demo/echo', ${time}, ${time} FROM project RETURNING id
          )
        INSERT INTO branches (thread_id, is_current, created_at, shown_at) SELECT id, true, ${time}, ${time} FROM thread
        RETURNING thread_id::text AS id, id::text AS "branchId"
      `.pipe(threadRows, inserted, query),
    ),
    session: (id) =>
      Effect.flatMap(now, (time) =>
        sql`
          INSERT INTO engine_sessions (thread_id, branch_id, engine, seen, created_at)
          SELECT thread_id, id, ${EngineId.make("test")}, 0, ${time} FROM branches WHERE thread_id = ${id} AND is_current
          RETURNING id::text
        `.pipe(
          sessionRows,
          inserted,
          Effect.map((session) => session.id),
          query,
        ),
      ),
    says: Effect.fnUntraced(function* ({ id, branchId }, { kind, sessionId = null, messageId, keepsFrom }) {
      const time = yield* now;
      const { position } = yield* sql`
        UPDATE threads SET last_position = last_position + 1 WHERE id = ${id} RETURNING last_position::float8 AS position
      `.pipe(positionRows, inserted);
      const head = JsonText.of(keepsFrom === undefined ? {} : { keepsFrom });
      yield* sql`
        INSERT INTO items (branch_id, position, kind, head, session_id, created_at)
        VALUES (${branchId}, ${position}, ${kind}, ${head}::text::jsonb, ${sessionId}, ${time})
      `;
      if (messageId !== undefined) {
        yield* sql`INSERT INTO thread_inbox (id, thread_id, position, created_at) VALUES (${messageId}, ${id}, ${position}, ${time})`;
      }
      return position;
    }, query),
    pass: (minutes) =>
      Effect.asVoid(query(sql`UPDATE session_parts SET told_at = told_at - make_interval(mins => ${minutes})`)),
  })),
);
const Stores = Layer.provideMerge(
  Layer.merge(ContextStoreLive, Ground),
  Layer.merge(MigratedDatabase, NodeCrypto.layer),
);

contextStoreContract(Stores);

layer(Stores)("the table of what sessions were told", (it) => {
  it.effect("go by what a branch shows of the one that it came from, and by nothing that was said after", () =>
    Effect.gen(function* () {
      const [store, ground, sql] = [yield* ContextStore, yield* ContextGround, yield* SqlClient.SqlClient];
      const from = yield* ground.thread;
      yield* ground.says(from, { kind: "User" });
      const at = yield* ground.says(from, { kind: "Assistant" });
      yield* ground.says(from, { kind: "User" });
      const fork = yield* ground.thread;
      yield* sql`UPDATE branches SET parent_id = ${from.branchId}, forked_at = ${at} WHERE id = ${fork.branchId}`;
      yield* sql`UPDATE threads SET last_position = 10 WHERE id = ${fork.id}`;
      const own = yield* ground.says(fork, { kind: "User" });
      expect((yield* store.marks(fork.branchId, 0)).map(({ position }) => position)).toEqual([own, 1]);
      expect(yield* store.countSpoken(fork.branchId, own + 1)).toBe(3);
    }),
  );
});
