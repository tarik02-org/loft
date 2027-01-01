// @module-tag database
import { OWN_STORE } from "@loft/domain/Credential";
import { CredentialName } from "@loft/domain/Keychain";
import type { NewValue } from "@loft/domain/Keychain";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";

import { AuthLive } from "../src/auth/AuthLive.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { SecretList } from "../src/keychain/SecretList.ts";
import { SecretListLive } from "../src/keychain/SecretListLive.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

const Listing = Layer.provideMerge(SecretListLive, AuthLive());
const make = Effect.fnUntraced(function* (name: string, value: NewValue) {
  const keychain = yield* makeKeychain();
  return yield* keychain.create({
    store: OWN_STORE,
    name: CredentialName.make(name),
    description: "",
    zones: NO_ZONE,
    value,
  });
});
const token: NewValue = { _tag: "Secret", value: "a value that is long enough" };

const setUp = Effect.gen(function* () {
  const { id: zoneId } = yield* zone;
  const [key, signIn, git] = [
    yield* make("users-key", { _tag: "NewSsh" }),
    yield* make("users-sign-in", token),
    yield* make("users-git", token),
  ];
  const { id } = yield* (yield* Catalog).createEnvironment({
    name: "users-machine",
    target: { _tag: "Ssh", host: "machine.example", credential: key },
    zones: onlyIn(zoneId),
  });
  yield* (yield* McpRegistry).create(
    {
      name: McpServerName.make("users-server"),
      title: "The harbour",
      at: atAddress("https://server.example/mcp"),
      signIn: { _tag: "Credential", ref: signIn },
      zones: onlyIn(zoneId),
    },
    { level: null },
  );
  return { key, signIn, git, environmentId: id };
});
/** Of all three what is stored beside the reference is not as this version of Loft has it. */
const breakThem = Effect.fnUntraced(function* ({ git }: { readonly git: string }) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE environments SET target = target || '{"port": "none"}' WHERE name = 'users-machine'`;
  yield* sql`UPDATE mcp_servers SET at = '{}', sign_in = sign_in || '{"_tag": "Later"}' WHERE name = 'users-server'`;
  yield* sql`
    INSERT INTO skills (name, source, current, updated_at)
    VALUES ('users-skill', jsonb_build_object('_tag', 'Repository', 'credential', ${git}::text), '{}', ${yield* now})
  `;
});
const clear = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM environments WHERE name = 'users-machine'`;
  yield* sql`DELETE FROM mcp_servers WHERE name = 'users-server'`;
  yield* sql`DELETE FROM skills WHERE name = 'users-skill'`;
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("counts what cannot be read as a use of its credential", () =>
    Effect.gen(function* () {
      const made = yield* setUp;
      yield* breakThem(made);
      const keychain = yield* makeKeychain();
      const { secrets } = yield* Effect.flatMap(SecretList, ({ all }) => all).pipe(Effect.provide(Listing));
      const usersOf = (ref: string) =>
        secrets.find(({ id }) => id === ref)?.users.map(({ kind, name, needsIt }) => [kind, name, needsIt]);
      const refused = [yield* Effect.flip(keychain.remove(made.key)), yield* Effect.flip(keychain.remove(made.signIn))];
      yield* clear;
      yield* keychain.remove(made.key);
      yield* keychain.remove(made.signIn);
      yield* keychain.remove(made.git);
      const seen = { users: [usersOf(made.key), usersOf(made.signIn), usersOf(made.git)], refused };
      expect(seen.users).toEqual([
        [["Environment", "users-machine", true]],
        [["MCP server", "The harbour", true]],
        [["Skill", "users-skill", true]],
      ]);
      expect(seen.refused).toMatchObject([
        { reason: { _tag: "InUse" }, detail: expect.stringContaining("users-machine") },
        { reason: { _tag: "InUse" }, detail: expect.stringContaining("The harbour") },
      ]);
    }),
  );

  it.effect("deletes no credential while it cannot be read which one something uses", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const made = yield* setUp;
      const keychain = yield* makeKeychain();
      yield* sql`UPDATE environments SET target = target || '{"credential": {"id": 1}}' WHERE name = 'users-machine'`;
      const exit = yield* Effect.exit(keychain.remove(made.git));
      const left = (yield* keychain.list).credentials.some(({ ref }) => ref === made.git);
      yield* clear;
      yield* Effect.forEach([made.key, made.signIn, made.git], keychain.remove);
      const seen = { isDefect: Exit.isFailure(exit) && Cause.hasDies(exit.cause), left };
      expect(seen).toEqual({ isDefect: true, left: true });
    }),
  );

  it.effect("deletes no credential that a skill, a plugin or a storage needs", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ref = yield* make("users-many", { _tag: "Login", username: "AKID", password: "a long password" });
      const place = JSON.stringify({
        _tag: "Plugin",
        kind: "s3",
        settings: { bucket: "users-bucket" },
        credential: ref,
      });
      const person = JSON.stringify({ login: "octocat", name: null, avatarUrl: null, isBot: false });
      const holders = [
        {
          set: Effect.flatMap(
            now,
            (time) => sql`
              INSERT INTO skills (name, source, current, updated_at)
              VALUES ('users-skill', jsonb_build_object('_tag', 'Repository', 'credential', ${ref}::text), '{}', ${time})
            `,
          ),
          end: sql`DELETE FROM skills WHERE name = 'users-skill'`,
        },
        {
          set: Effect.flatMap(
            now,
            (time) => sql`
              INSERT INTO plugin_coding.accounts (kind, address, credential, name, person, created_at)
              VALUES ('github', 'https://github.example', ${ref}, 'users-account', ${person}::text::jsonb, ${time})
            `,
          ),
          end: sql`DELETE FROM plugin_coding.accounts WHERE credential = ${ref}`,
        },
        {
          set: Effect.flatMap(
            now,
            (time) =>
              sql`INSERT INTO storages (name, place, created_at) VALUES ('users-storage', ${place}::text::jsonb, ${time})`,
          ),
          end: sql`DELETE FROM storages WHERE name = 'users-storage'`,
        },
      ];
      const { remove } = yield* makeKeychain();
      const seen = yield* Effect.forEach(holders, ({ set, end }) =>
        Effect.gen(function* () {
          yield* set;
          const error = yield* Effect.flip(remove(ref));
          const { secrets } = yield* Effect.flatMap(SecretList, ({ all }) => all).pipe(Effect.provide(Listing));
          yield* end;
          const users = secrets.find((one) => one.ref === ref)?.users ?? [];
          return { error, holding: users.filter(({ holdsIt }) => holdsIt).map(({ kind }) => kind) };
        }),
      );
      yield* remove(ref);
      expect(seen).toMatchObject([
        { holding: ["Skill"], error: { reason: { _tag: "InUse" }, detail: expect.stringContaining("users-skill") } },
        {
          holding: ["GitHub account"],
          error: { reason: { _tag: "InUse" }, detail: expect.stringContaining("users-account") },
        },
        {
          holding: ["Storage"],
          error: { reason: { _tag: "InUse" }, detail: expect.stringContaining("users-storage") },
        },
      ]);
    }),
  );

  it.effect("deletes the sign-in to an MCP server, which can be signed in to again", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { signIn: ref, key, git } = yield* setUp;
      yield* sql`
        UPDATE mcp_servers SET sign_in = jsonb_build_object('_tag', 'OAuth', 'ref', ${ref}::text)
        WHERE name = 'users-server'
      `;
      const { secrets } = yield* Effect.flatMap(SecretList, ({ all }) => all).pipe(Effect.provide(Listing));
      const keychain = yield* makeKeychain();
      yield* keychain.remove(ref);
      const { credentials } = yield* keychain.list;
      yield* clear;
      yield* Effect.forEach([key, git], keychain.remove);
      const seen = {
        users: secrets.find((one) => one.ref === ref)?.users,
        isThere: credentials.some((one) => one.ref === ref),
      };
      expect(seen).toMatchObject({ users: [{ name: "The harbour", needsIt: true, holdsIt: false }], isThere: false });
    }),
  );
});
