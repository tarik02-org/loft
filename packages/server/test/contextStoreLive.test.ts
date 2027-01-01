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

import { makeContextQueries } from "../src/context/ContextsLive.ts";
import { LOFT } from "../src/context/part.ts";
import { ContextGround, contextStoreContract } from "./support/contracts/contextStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const threadRows = rows(Schema.Struct({ id: ThreadId, branchId: BranchId }));
const sessionRows = rows(Schema.Struct({ id: EngineSessionId }));
const positionRows = rows(Schema.Struct({ position: Schema.Int }));
const detailRows = rows(Schema.Struct({ details: Schema.NullOr(Schema.Json) }));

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
const Stores = Layer.provideMerge(Ground, Layer.merge(MigratedDatabase, NodeCrypto.layer));

contextStoreContract(Stores, makeContextQueries());

layer(Stores)("the table of what sessions were told", (it) => {
  it.effect("go by what a branch shows of the one that it came from, and by nothing that was said after", () =>
    Effect.gen(function* () {
      const [store, ground, sql] = [yield* makeContextQueries(), yield* ContextGround, yield* SqlClient.SqlClient];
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

  it.effect("stores what is known without a handover tag while reading, rolling back and inheriting legacy rows", () =>
    Effect.gen(function* () {
      const [store, ground, sql] = [yield* makeContextQueries(), yield* ContextGround, yield* SqlClient.SqlClient];
      const thread = yield* ground.thread;
      const from = yield* ground.session(thread.id);
      const first = yield* ground.says(thread, { kind: "User" });
      yield* store.tell(from, {
        told: [{ id: "loft/fresh", source: LOFT, title: "Fresh", text: "now", known: { n: 1 } }],
        leftOut: [],
        gone: [],
      });
      const stored = yield* sql`
        SELECT details FROM session_parts WHERE session_id = ${from} AND place = 'message' AND id = 'loft/fresh'
      `.pipe(detailRows);
      expect(stored).toEqual([{ details: { details: { n: 1 } } }]);

      yield* store.tell(from, {
        told: [{ id: "loft/legacy", source: LOFT, title: "Legacy", text: "first", known: { n: 1 } }],
        leftOut: [],
        gone: [],
      });
      yield* sql`
        UPDATE session_parts
        SET details = '{"way": "changes", "details": {"n": 1}}'::jsonb
        WHERE session_id = ${from} AND place = 'message' AND id = 'loft/legacy'
      `;
      const second = yield* ground.says(thread, { kind: "User" });
      yield* store.tell(from, {
        told: [{ id: "loft/legacy", source: LOFT, title: "Legacy", text: "second", known: { n: 2 } }],
        leftOut: [],
        gone: [],
      });
      const to = yield* ground.session((yield* ground.thread).id);
      yield* store.inherit({ to, from, position: first });
      expect((yield* store.toldFrom(to, 0)).find(({ id }) => id === "loft/legacy")?.known).toEqual({ n: 1 });

      yield* store.forgetFrom(from, second);
      expect((yield* store.toldFrom(from, 0)).find(({ id }) => id === "loft/legacy")?.known).toEqual({ n: 1 });
    }),
  );
});
