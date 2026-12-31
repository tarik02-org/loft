// @module-tag database
import { query } from "@loft/database/statements";
import { McpServerName } from "@loft/domain/McpServer";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { SignInStore } from "../src/credentials/SignInStore.ts";
import { SignInStoreLive } from "../src/credentials/SignInStoreLive.ts";
import { SignInGround, signInStoreContract, signInTo } from "./support/contracts/signInStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

let made = 0;
const Ground = Layer.effect(
  SignInGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    server: Effect.suspend(() => {
      const name = McpServerName.make(`tides-${(made += 1)}`);
      return Effect.as(
        query(sql`
          INSERT INTO mcp_servers (name, at, sign_in)
          VALUES (${name}, '{"_tag": "Address", "url": "https://tides.example", "isPrivate": false}', '{"_tag": "OAuth", "ref": null}')
        `),
        name,
      );
    }),
  })),
);
const Stores = Layer.provideMerge(Layer.merge(SignInStoreLive, Ground), MigratedDatabase);

signInStoreContract(Stores);

layer(Stores)("the table of started sign-ins", (it) => {
  it.effect("gives one to a single one of those who come with it at once, and keeps none that is over", () =>
    Effect.gen(function* () {
      const [store, sql] = [yield* SignInStore, yield* SqlClient.SqlClient];
      const [old, one] = [signInTo(null), signInTo(null)];
      yield* store.add(old);
      yield* TestClock.adjust("61 minutes");
      yield* store.add(one);
      const left =
        yield* sql`SELECT state_hash AS hash FROM sign_ins WHERE state_hash = ANY(${[old.stateHash, one.stateHash]}::text[])`;
      const take = store.take("Service", one.stateHash, one.holderHash);
      const taken = yield* Effect.all([take, take, take], { concurrency: "unbounded" });
      expect(left).toEqual([{ hash: one.stateHash }]);
      expect(taken.filter((found) => found !== undefined)).toHaveLength(1);
    }),
  );

  it.effect("lose what was started for a server that is removed", () =>
    Effect.gen(function* () {
      const [store, ground, sql] = [yield* SignInStore, yield* SignInGround, yield* SqlClient.SqlClient];
      const name = yield* ground.server;
      const one = signInTo(name);
      yield* store.add(one);
      yield* sql`DELETE FROM mcp_servers WHERE name = ${name}`;
      expect(yield* store.take("McpServer", one.stateHash, one.holderHash)).toBeUndefined();
    }),
  );
});
