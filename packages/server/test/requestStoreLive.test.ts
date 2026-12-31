// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { RequestStore } from "../src/access/RequestStore.ts";
import { RequestStoreLive } from "../src/access/RequestStoreLive.ts";
import type { Asking } from "../src/access/RequestStoreTest.ts";
import { RequestGround, VISIT, add, approvalOf, requestStoreContract } from "./support/contracts/requestStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asIds = rows(Schema.Struct({ id: ThreadId }));

const Ground = Layer.effect(
  RequestGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    thread: ({ parentId, startedBy, isSettled = false }: Asking = {}) =>
      Effect.flatMap(now, (time) =>
        sql`
          WITH project AS (INSERT INTO projects (settled, zone_id, created_at, touched_at) SELECT ${isSettled}::boolean, id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
          INSERT INTO threads (project_id, title, model, parent_id, parent_call_id, started_by, started_call_id, created_at, updated_at)
          SELECT id, 'Tides', 'demo/echo', ${parentId ?? null}::uuid, ${parentId === undefined ? null : "call"},
            ${startedBy ?? null}::uuid, ${startedBy === undefined ? null : "call"}, ${time}, ${time}
          FROM project
          RETURNING id::text
        `.pipe(
          asIds,
          inserted,
          Effect.map(({ id }) => id),
          query,
        ),
      ),
  })),
);
const Requests = Layer.provideMerge(Layer.merge(RequestStoreLive, Ground), MigratedDatabase);

requestStoreContract(Requests);

layer(Requests)("the table of requests", (it) => {
  const started = Effect.gen(function* () {
    const threadId = yield* (yield* RequestGround).thread();
    return { threadId, callId: CallId.make("call"), key: "a" };
  });

  it.effect("has one request, and one answer, where two come at the same moment", () =>
    Effect.gen(function* () {
      const store = yield* RequestStore;
      const place = yield* started;
      const added = yield* Effect.all(
        [store.add(place, { ask: VISIT, answer: null }), store.add(place, { ask: VISIT, answer: null })],
        { concurrency: 2 },
      );
      const { id } = yield* Effect.flatMap(store.at(place), Effect.fromNullishOr);
      const came = yield* Effect.all([store.answer(id, { _tag: "Visited" }), store.answer(id, { _tag: "Declined" })], {
        concurrency: 2,
      });
      expect(added.filter(Boolean)).toHaveLength(1);
      expect(new Set(came)).toEqual(new Set(["first", "late"]));
    }),
  );

  it.effect("leaves out what only a later version knows, and goes with its thread", () =>
    Effect.gen(function* () {
      const store = yield* RequestStore;
      const place = yield* started;
      const known = yield* add(place, approvalOf("shop"));
      yield* add({ ...place, key: "b" }, VISIT);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE requests SET ask = '{"_tag":"Later"}' WHERE thread_id = ${place.threadId} AND key = 'b'`;
      const shown = yield* store.ofThread(place.threadId);
      yield* sql`DELETE FROM threads WHERE id = ${place.threadId}`;
      expect(shown.map(({ id }) => id)).toEqual([known.id]);
      expect(yield* store.get(known.id)).toBeUndefined();
    }),
  );
});
