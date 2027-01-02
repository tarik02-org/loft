// @module-tag database
import { expect, layer } from "@effect/vitest";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { migrations } from "../src/server/migrations.ts";
import { ProgramStore } from "../src/server/ProgramStore.ts";
import { ProgramStoreLive } from "../src/server/ProgramStoreLive.ts";
import { programStoreContract } from "./programStoreContract.ts";

const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE SCHEMA plugin_microsandbox`;
    yield* migrations["0001_Tables"];
    yield* migrations["0002_Limits"];
    yield* migrations["0003_Together"];
    yield* migrations["0004_Room"];
    yield* migrations["0005_Awake"];
  }),
);
const Programs = ProgramStoreLive.pipe(Layer.provideMerge(Tables), Layer.provideMerge(DatabaseTest));

programStoreContract(Programs);

layer(Programs)("the table of programs", (it) => {
  it.effect("says when each was there the last time", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { add, called, left } = yield* ProgramStore;
      const said = { name: "kvm", version: "1.0.0", problem: null };
      const { id } = yield* add("key", said);
      for (const isThere of [called("key", said), left(id)]) {
        yield* sql`UPDATE plugin_microsandbox.programs SET seen_at = ${yield* now} - interval '1 hour'`;
        yield* isThere;
        const late =
          yield* sql`SELECT 1 FROM plugin_microsandbox.programs WHERE seen_at < ${yield* now} - interval '1 minute'`;
        expect(late).toEqual([]);
      }
    }),
  );
});
