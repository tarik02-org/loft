// @module-tag database
import { rows } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { OWN_STORE } from "@loft/domain/Credential";
import { CredentialName } from "@loft/domain/Keychain";
import { PluginId } from "@loft/domain/Plugin";
import { NO_ZONE } from "@loft/domain/Zones";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { AuthLive } from "../src/auth/AuthLive.ts";
import { SecretList } from "../src/keychain/SecretList.ts";
import { SecretListLive } from "../src/keychain/SecretListLive.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

const asSealed = rows(Schema.Struct({ name: Schema.String, sealed: Schema.Uint8Array }));
const PROMPT = { kindName: "Bell", name: "Noon", text: "Ring with `loft/bell-key` at noon", row: "noon" };

/** Keeps what the makers of bells sign with. */
const bellsPlugin = ServerPlugin.make({
  id: "bells",
  name: "Bells",
  description: "",
  tables: {
    migrations: {
      "0001_Bells": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE plugin_bells.bells (name text PRIMARY KEY, sealed bytea NOT NULL)`;
      }),
    },
  },
  layer: Keychain.addMade(
    Effect.map(SqlClient.SqlClient, (sql) => ({
      sealed: {
        what: "Signatures of bells",
        columns: ["bells.sealed"],
        list: query(asSealed(sql`SELECT name, sealed FROM plugin_bells.bells`)),
      },
      prompts: Effect.succeed([PROMPT]),
    })),
  ),
});
const others = lettingOut([bellsPlugin], Keychain);

const Listing = Layer.provideMerge(SecretListLive, AuthLive());
const sealsOf = (what: string) =>
  Effect.flatMap(SecretList, ({ serverKey }) => serverKey).pipe(
    Effect.map(({ seals }) => seals.find((one) => one.what === what)),
    Effect.provide(Listing),
  );

layer(LoftTest({ plugins: [bellsPlugin, others.plugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("opens what a plugin sealed only under its name", () =>
    Effect.gen(function* () {
      const { seal, open } = yield* others.services;
      const sealed = yield* seal("noon", Redacted.make("s1gn-0f-noon"));
      const read = (name: string) => Effect.map(open(name, sealed), Option.map(Redacted.value));
      const seen = {
        isPlain: new TextDecoder().decode(sealed).includes("s1gn"),
        same: yield* read("noon"),
        other: yield* read("midnight"),
        sealed,
      };
      expect(seen).toMatchObject({ isPlain: false, same: Option.some("s1gn-0f-noon"), other: Option.none() });
    }),
  );

  it.effect("counts it with all that the server's key opens, and what it does not, while the plugin runs", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { seal } = yield* others.services;
      // Sealed by another plugin, so it is nothing that this one can open.
      yield* sql`INSERT INTO plugin_bells.bells (name, sealed) VALUES ('noon', ${yield* seal("noon", Redacted.make("x"))})`;
      const count = yield* sealsOf("Signatures of bells");
      const plugins = yield* Plugins;
      yield* plugins.turn(PluginId.make("bells"), false);
      const off = yield* sealsOf("Signatures of bells");
      yield* plugins.turn(PluginId.make("bells"), true);
      const seen = { count, off };
      expect(seen).toEqual({ count: { what: "Signatures of bells", count: 1, closed: 1 }, off: undefined });
    }),
  );

  it.effect("finds a credential that a prompt of a plugin speaks of", () =>
    Effect.gen(function* () {
      const { create } = yield* makeKeychain();
      const ref = yield* create({
        store: OWN_STORE,
        name: CredentialName.make("bell-key"),
        description: "",
        value: { _tag: "Secret", value: "k3y-of-bells" },
        zones: NO_ZONE,
      });
      const { secrets } = yield* Effect.flatMap(SecretList, ({ all }) => all).pipe(Effect.provide(Listing));
      const users = secrets.find((one) => one.ref === ref || one.name === "loft/bell-key")?.users;
      expect(users).toEqual([
        {
          kind: "Bell",
          name: "Noon",
          place: { page: "bells", row: "noon" },
          needsIt: false,
          holdsIt: false,
          problem: null,
        },
      ]);
    }),
  );
});
