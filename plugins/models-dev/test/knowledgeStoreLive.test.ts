// @module-tag database
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { KnowledgeStore } from "../src/server/KnowledgeStore.ts";
import { KnowledgeStoreLive } from "../src/server/KnowledgeStoreLive.ts";
import { migrations } from "../src/server/migrations.ts";
import { knowledgeStoreContract } from "./knowledgeStoreContract.ts";

const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    yield* (yield* SqlClient.SqlClient)`CREATE SCHEMA plugin_models_dev`;
    yield* migrations["0001_Tables"];
  }),
);
const Store = KnowledgeStoreLive.pipe(Layer.provideMerge(Tables), Layer.provideMerge(DatabaseTest));

knowledgeStoreContract(Store);

layer(Store)("the tables of models.dev", (it) => {
  it.effect("is due again in an hour, and in a day once it was read", () =>
    Effect.gen(function* () {
      const { begin, end, refreshing } = yield* KnowledgeStore;
      const sql = yield* SqlClient.SqlClient;
      const isDueAfter = Effect.fnUntraced(function* (time: string) {
        yield* sql`UPDATE plugin_models_dev.refreshing SET next_at = next_at - ${time}::interval`;
        return (yield* refreshing)?.isDue;
      });
      yield* begin;
      const hour = [yield* isDueAfter("59 minutes"), yield* isDueAfter("1 minute")];
      yield* end(null);
      const day = [yield* isDueAfter("23 hours"), yield* isDueAfter("1 hour")];
      expect([hour, day]).toEqual([
        [false, true],
        [false, true],
      ]);
    }),
  );
});
