// @module-tag database
import { ask } from "@loft/database/Store";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { AccountStoreLive } from "../src/server/AccountStoreLive.ts";
import { migrations } from "../src/server/migrations.ts";
import { SentStore } from "../src/server/SentStore.ts";
import { SentStoreLive } from "../src/server/SentStoreLive.ts";
import { accountStoreContract } from "./accountStoreContract.ts";
import { sentStoreContract } from "./sentStoreContract.ts";

const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE zones (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_slack`;
    yield* migrations["0001_Tables"];
  }),
);

const Database = Layer.provideMerge(Tables, DatabaseTest);
accountStoreContract(Layer.provide(AccountStoreLive, Database));
sentStoreContract(Layer.provide(SentStoreLive, Database));

layer(Layer.provideMerge(SentStoreLive, Database))("what Slack never said a word of", (it) => {
  it.effect("is an agent's for good, and what the person wrote at other times is theirs", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* SentStore;
      yield* TestClock.adjust("1 hour");
      const begun = (yield* Clock.currentTimeMillis) / 1000 - 600;
      yield* sql`
        INSERT INTO plugin_slack.sent (team_id, channel, begun_at) VALUES ('T0AC', 'C0TIDE', to_timestamp(${begun}))
      `;
      const [then, later] = [`${begun + 2}.000100`, `${begun + 300}.000100`];
      const { sent } = yield* ask(store.among({ teamId: "T0AC", channel: "C0TIDE" }, [then, later]));
      expect([...sent]).toEqual([then]);
    }),
  );
});
