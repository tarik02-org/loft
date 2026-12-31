// @module-tag database
import { atomically } from "@loft/database/statements";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { LeftCallStore } from "../src/agent/LeftCallStore.ts";
import { LeftCallStoreLive } from "../src/agent/LeftCallStoreLive.ts";
import { atOnce } from "./support/atOnce.ts";
import { CallGround, callIn, leftCallStoreContract } from "./support/contracts/leftCallStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { threadRow } from "./support/loft/threadRow.ts";

const Ground = Layer.effect(
  CallGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({ thread: threadRow(sql) })),
);
const Calls = Layer.provideMerge(Layer.merge(LeftCallStoreLive, Ground), MigratedDatabase);

leftCallStoreContract(Calls);

layer(Calls, { excludeTestServices: true })("the table of left calls", (it) => {
  it.effect("gives calls that are left at the same moment a number each", () =>
    Effect.gen(function* () {
      const store = yield* LeftCallStore;
      const threadId = yield* (yield* CallGround).thread;
      const leave = (callId: string) => atomically(store.add({ ...callIn(threadId, callId), tool: "bash", input: {} }));
      const both = yield* atOnce(leave("one"), leave("two"), "thread");
      expect([...both, yield* leave("two")]).toEqual([1, 2, 2]);
    }),
  );

  it.effect("goes with its thread", () =>
    Effect.gen(function* () {
      const store = yield* LeftCallStore;
      const call = callIn(yield* (yield* CallGround).thread);
      yield* store.add({ ...call, tool: "bash", input: {} });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM threads WHERE id = ${call.threadId}`;
      expect(yield* store.ofThread(call.threadId)).toEqual([]);
    }),
  );
});
