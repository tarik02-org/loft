// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { OAuthAppId } from "@loft/domain/Connection";
import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { CredentialName } from "@loft/domain/Keychain";
import type { NewValue } from "@loft/domain/Keychain";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { PluginId } from "@loft/domain/Plugin";
import { ProviderName } from "@loft/domain/Provider";
import { oauthAppSecretId, secretId } from "@loft/domain/Secret";
import type { Secret } from "@loft/domain/Secret";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";

import { removeProvider } from "../src/actions/removeProvider.ts";
import { AuthLive } from "../src/auth/AuthLive.ts";
import { Auth } from "../src/auth/Auth.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { Connections } from "../src/credentials/Connections.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { makeSealed } from "../src/keychain/sealed.ts";
import { SecretList } from "../src/keychain/SecretList.ts";
import { SecretListLive } from "../src/keychain/SecretListLive.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { installedPlugins } from "./support/installed.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Providers } from "../src/providers/Providers.ts";
import { Secrets } from "../src/secrets/Secrets.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { automate, automationsOut } from "./support/kits/automationKit.ts";
import { FORGE_ADDRESS } from "@loft/plugin-coding/testing/fakeForge";
import { makeGateway } from "./support/kits/modelKit.ts";
import { environment, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call } from "./support/plain.ts";
import { saveSettings, saveZone } from "./support/saidSettings.ts";
import { FREE_CREDENTIALS, ofCredential, ofOwn, zoneSays } from "./support/policies.ts";

const Listing = Layer.provideMerge(SecretListLive, AuthLive());
const all = Effect.flatMap(SecretList, (list) => list.all);
const secretOf = (ref: string) =>
  Effect.gen(function* () {
    const { secrets } = yield* all;
    return yield* Effect.fromNullishOr(secrets.find(({ id }) => id === ref));
  }).pipe(Effect.provide(Listing));
const kindsOf = ({ troubles }: Secret) => troubles.map(({ kind }) => kind).toSorted();

let made = 0;
const credential = Effect.fnUntraced(function* (zoneIds: ReadonlyArray<ZoneId> = [], value?: NewValue) {
  made += 1;
  return yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name: CredentialName.make(`secret-${made}`),
    description: "",
    zones: onlyIn(...zoneIds),
    value: value ?? { _tag: "Secret", value: `a value of its own ${made}` },
  });
});
const nameOf = (ref: CredentialRef) => ref.slice(OWN_STORE.length + 1);
const automation = (title: string, prompt: string) =>
  automate({
    projectId: null,
    title,
    prompt,
    trigger: { _tag: "Every", minutes: 60 },
    destination: { _tag: "NewProject", environmentIds: [], model: ModelId.make("demo/echo"), effort: null },
    isOn: false,
  });
const needing = ({ users }: Secret) => users.filter(({ needsIt }) => needsIt);
const said = ({ users }: Secret) => users.map(({ kind, name, needsIt }) => [kind, name, needsIt]);

const usedAt = (ref: CredentialRef, days: number, threadId: ThreadId | null = null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const time = sql`${yield* now} - make_interval(days => ${days}::int)`;
    yield* sql`
      INSERT INTO credential_uses (secret, by, place, thread_id, first_at, last_at)
      VALUES (${ref}, 'command', '', ${threadId}, ${time}, ${time})
    `;
  });

/** Bytes in the database that are no secrets, or that a key of the project or the file and not the server's is for. */
const NOT_SEALED = [
  "called_skill_files.content",
  // Of the server and of Pi.
  "contents.bytes",
  "contents.bytes",
  "contents.hash",
  "contents.hash",
  "entry_parts.hash",
  "found_plugins.file",
  "icons.bytes",
  "item_parts.hash",
  "passkeys.public_key",
  "plugin_builds.file",
  "prepared.hash",
  "session_parts.hash",
  "skill_files.content",
  "terminal_output.data",
  "uploads.hashes",
  "uploads.rest",
  "workspace_files.content",
];

layer(LoftTest({ plugins: [...installedPlugins.filter(({ id }) => id !== "pi"), automationsOut] }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("says what uses a credential, wherever a person can choose one or name one", () =>
    Effect.gen(function* () {
      const time = yield* now;
      const sql = yield* SqlClient.SqlClient;
      const catalog = yield* Catalog;
      const { id: zoneId } = yield* zone;
      const key = yield* credential([], { _tag: "NewSsh" });
      const machine = yield* catalog.createEnvironment({
        name: "reached",
        target: { _tag: "Ssh", host: "machine.example", credential: key },
        zones: onlyIn(zoneId),
      });
      const token = yield* credential([zoneId]);
      const other = CredentialRef.make(`${token}-more`);
      yield* (yield* McpRegistry).create(
        {
          name: McpServerName.make("tracker"),
          title: "tracker",
          at: atAddress("https://tracker.example/mcp"),
          signIn: { _tag: "Credential", ref: token },
          zones: onlyIn(zoneId),
        },
        { level: null },
      );
      yield* automation("Names it", `Ask with ${token}.`);
      yield* automation("Names another", `Ask with ${other}`);
      // What holds in another zone says nothing of this credential.
      const elsewhere = yield* zone;
      yield* zoneSays(elsewhere.id, ofCredential("loft/*", "never"));
      yield* saveZone(elsewhere.id, { name: "elsewhere", settings: { instructions: `Never use \`${token}\`.` } });
      yield* saveSettings({ instructions: `For the tracker there is \`${token}\`.` });
      yield* catalog.createPreset({
        name: "On call",
        mode: "default",
        priority: 1,
        settings: { instructions: `Use ${token}.` },
        holds: [{ _tag: "Everywhere" }],
      });
      yield* catalog.createPolicy({
        name: "house",
        lines: [ofCredential(key, "allow"), ofCredential(token, "never"), ofOwn("credentials.use", "ask")],
        holds: [{ _tag: "Everywhere" }],
      });
      const source = JSON.stringify({
        _tag: "Repository",
        url: "https://git.example/skills",
        ref: null,
        folder: "",
        credential: token,
      });
      const current = JSON.stringify({ digest: "d", commit: null, description: "", notes: [] });
      yield* sql`
        INSERT INTO skills (name, source, current, updated_at) VALUES ('from-git', ${source}::text::jsonb, ${current}::text::jsonb, ${time})
      `;
      const person = JSON.stringify({ login: "octocat", name: null, avatarUrl: null, isBot: false });
      yield* sql`
        INSERT INTO plugin_coding.accounts (kind, address, credential, name, person, created_at)
        VALUES ('atlassian', ${FORGE_ADDRESS}, ${token}, 'octocat', ${person}::text::jsonb, ${time})
      `;
      yield* sql`
        INSERT INTO plugin_aperture.servers (name, address, credential, account, created_at)
        VALUES ('work', 'https://aperture.example', ${token}, 'loft', ${time})
      `;
      const found = { key: yield* secretOf(key), token: yield* secretOf(token) };
      yield* sql`DELETE FROM skills WHERE name = 'from-git'`;
      const seen = { ...found, environmentId: machine.id };
      expect(said(seen.key)).toEqual([
        ["Environment", "reached", true],
        ["Policy", `house: Allow: ${key.slice("loft/".length)}`, false],
      ]);
      expect(seen.key.users.map(({ place }) => place)).toMatchObject([
        { page: "environments", row: seen.environmentId },
        { page: "permissions" },
      ]);
      // The server reaches it, so the key may be in no zone.
      expect(kindsOf(seen.key)).toEqual([]);
      expect(said(seen.token)).toEqual([
        ["MCP server", "tracker", true],
        ["Skill", "from-git", true],
        ["Aperture", "aperture/work", true],
        ["Atlassian account", "atlassian/octocat", true],
        ["Automation", "Names it", false],
        ["Instructions", "General", false],
        ["Instructions", "On call", false],
        ["Policy", `house: Never: ${token.slice("loft/".length)}`, false],
      ]);
      // Each says where it is.
      expect(seen.token.users.map(({ place: { page } }) => page)).toEqual([
        "mcp",
        "skills",
        "aperture",
        "coding",
        "automations",
        "general",
        "presets",
        "permissions",
      ]);
      expect(seen.token.users.flatMap(({ kind, place: { row } }) => (row === null ? [kind] : []))).toEqual([
        "Instructions",
      ]);
      expect(seen.token.troubles).toEqual([]);
    }),
  );

  it.effect("names each storage, also one that gets no new files", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const login = yield* credential([], { _tag: "Login", username: "AKID", password: "of the former bucket" });
      const place = {
        _tag: "Plugin",
        kind: "s3",
        settings: { bucket: "old" },
        credential: login,
      };
      const [storage] = yield* sql<{ id: string }>`
        INSERT INTO storages (name, place, created_at) VALUES ('old', ${JSON.stringify(place)}::text::jsonb, ${yield* now}) RETURNING id::text
      `;
      const secret = yield* secretOf(login);
      yield* sql`DELETE FROM storages WHERE name = 'old'`;
      expect(needing(secret)).toMatchObject([
        { kind: "Storage", name: "old", place: { page: "files", row: storage?.id } },
      ]);
      expect(kindsOf(secret)).toEqual([]);
    }),
  );

  it.effect("remembers the last uses: by what, where and for which thread, together if they follow each other", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { id: zoneId } = yield* zone;
      yield* zoneSays(zoneId, ...FREE_CREDENTIALS);
      const env = yield* environment(zoneId);
      const ref = yield* credential([zoneId]);
      const { id } = yield* thread([env]);
      const command = call("bash", { command: "true", cwd: env.cwd, credentials: { TOKEN: ref } });
      yield* say(id, command);
      // As if that had been two hours ago.
      yield* sql`
        UPDATE credential_uses SET first_at = first_at - interval '2 hours', last_at = last_at - interval '2 hours'
        WHERE secret = ${ref}
      `;
      yield* say(id, command);
      yield* say(id, command);
      yield* say(id, call("reveal_credential", { name: ref, reason: "to see it" }));
      const at = env.name;
      const current = Date.now();
      const secret = yield* secretOf(ref);

      expect(secret.uses?.map(({ by, at: where, threadId, count }) => [by, where, threadId, count])).toEqual([
        ["reveal", "", id, 1],
        ["command", at, id, 2],
        ["command", at, id, 1],
      ]);
      const [last, , first] = secret.uses ?? [];
      expect(current - (last?.last ?? 0)).toBeLessThan(60_000);
      expect(current - (first?.last ?? 0)).toBeGreaterThan(7_100_000);
      // A command has it in its zone, and nothing is wrong with that.
      expect(secret.troubles).toEqual([]);
    }),
  );

  it.effect("keeps a short history, however often something is used", () =>
    Effect.gen(function* () {
      const uses = yield* CredentialUses;
      const ref = yield* credential();
      yield* Effect.forEach(Array.from({ length: 60 }), (_, index) =>
        uses.record(ref, { by: "environment", at: `machine-${index}` }),
      );
      const rows = (yield* uses.all).get(ref) ?? [];
      const count = { rows: rows.length, latest: rows[0]?.at };
      expect(count).toEqual({ rows: 30, latest: "machine-59" });
    }),
  );

  it.effect("writes down which thread asked a model with a provider's key and headers", () =>
    Effect.gen(function* () {
      const { id, name, secret } = yield* Effect.gen(function* () {
        const { name: gateway, model } = yield* makeGateway;
        const started = yield* (yield* Threads).start("user", {
          place: { parentId: null, environmentIds: [] },
          model,
          effort: null,
          title: "made here",
          message: { text: "Is it?", attachmentIds: [] },
        });
        yield* (yield* AgentRunner).wake(started.id);
        yield* settled(started.id, 0);
        return { id: started.id, name: gateway, secret: yield* secretOf(`loft/${gateway}-api-key`) };
      }).pipe(Effect.scoped);
      const inThreads = secret.uses?.filter(({ threadId }) => threadId !== null);
      expect(inThreads).toMatchObject([{ by: "provider", at: name, threadId: id }]);
      expect(secret.users).toMatchObject([{ kind: "Model provider", name, needsIt: true }]);
      // The server itself uses it, so it need not be in a zone.
      expect(kindsOf(secret)).toEqual([]);
    }),
  );

  it.effect("knows nothing of the uses of one that is gone, when there is another of its name", () =>
    Effect.gen(function* () {
      const [providers, connections, kept] = [yield* Providers, yield* Connections, yield* CredentialUses];
      const name = ProviderName.make("again");
      const save = providers.save(name, {
        baseUrl: "http://127.0.0.1:1",
        protocol: null,
        key: { _tag: "New", value: "k" },
        headers: [{ name: "x-team", value: "a" }],
        offersAll: true,
        anyway: true,
      });
      const app = OAuthAppId.make("0a1b2c3d-0000-4000-8000-00000000000a");
      const ids = [CredentialRef.make("loft/again-api-key"), secretId("headers", name), oauthAppSecretId(app)];
      const counts = Effect.map(kept.all, (used) => ids.map((id) => used.get(id)?.length ?? 0));

      yield* save;
      yield* Effect.forEach(ids, (id) => kept.record(id, { by: "provider", at: name }));
      const before = yield* counts;
      yield* removeProvider(name);
      yield* connections.removeApp(app);
      const saved = yield* save;
      const after = yield* counts;
      yield* removeProvider(name);
      const uses = { ref: saved.credential, before, after };
      expect(uses).toEqual({ ref: "loft/again-api-key", before: [1, 1, 1], after: [0, 0, 0] });
    }),
  );
  it.effect("tells which have the same value, also when one is a token for Loft itself", () =>
    Effect.gen(function* () {
      const value = "the-very-same-value";
      const first = yield* credential([], { _tag: "Secret", value });
      const second = yield* credential([], { _tag: "Login", username: "somebody", password: value });
      const { found, token } = yield* Effect.gen(function* () {
        const created = yield* (yield* Auth).createToken({ name: "backup script", limits: null, days: null });
        const copy = yield* credential([], { _tag: "Secret", value: created.secret });
        const { secrets } = yield* all;
        const same = (name: string) =>
          secrets
            .find((one) => one.name === name)
            ?.troubles.filter(({ kind }) => kind === "sameValue")
            .map(({ text }) => text);
        return {
          token: { copy, text: same("backup script") },
          found: { first, second, of: [first, second, copy].map(same) },
        };
      }).pipe(Effect.provide(Listing));
      expect(found.of).toEqual([
        [`It has the same value as ${found.second}.`],
        [`It has the same value as ${found.first}.`],
        ["It has the same value as backup script."],
      ]);
      expect(token.text).toEqual([`It has the same value as ${token.copy}.`]);
    }),
  );
  it.effect("compares the zones of a credential with where it is used", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const [here, there] = [yield* zone, yield* zone];
      const both = [here.id, there.id];
      const nowhere = yield* credential([]);
      // It is for the server alone, which needs no zone.
      const forServer = yield* credential([], { _tag: "NewSsh" });
      const wide = yield* credential(both, { _tag: "NewSsh" });
      const inUse = yield* credential(both);
      const inBoth = yield* credential(both);
      for (const [name, key] of [
        ["zones-one", forServer],
        ["zones-two", wide],
      ] as const) {
        yield* catalog.createEnvironment({
          name,
          target: { _tag: "Ssh", host: "machine.example", credential: key },
          zones: onlyIn(here.id),
        });
      }
      const inHere = yield* thread([yield* environment(here.id)]);
      const inThere = yield* thread([yield* environment(there.id)]);
      yield* usedAt(inUse, 0, inHere.id);
      yield* usedAt(inBoth, 0, inHere.id);
      yield* usedAt(inBoth, 0, inThere.id);
      const seen = {
        there: there.name,
        secrets: yield* Effect.forEach([nowhere, forServer, wide, inUse, inBoth], secretOf),
      };
      expect(seen.secrets.map(kindsOf)).toEqual([["noZone"], [], ["moreZones"], ["moreZones"], []]);
      expect(seen.secrets[2]?.troubles[0]?.text).toContain(seen.there);
    }),
  );

  it.effect("tells what the server's key does not open, and when its file is gone or another", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sql = yield* SqlClient.SqlClient;
      const ref = yield* credential();
      const { path } = yield* (yield* Secrets).file;
      const key = Effect.provide(
        Effect.flatMap(SecretList, (list) => list.serverKey),
        Listing,
      );
      const before = yield* key;
      yield* sql`UPDATE credentials SET sealed = '\\x00112233445566778899aabbccddeeff0011223344' WHERE name = ${nameOf(ref)}`;
      const secret = yield* secretOf(ref);
      const kept = yield* fs.readFile(path);
      yield* fs.remove(path);
      const missing = yield* key;
      yield* fs.writeFile(path, kept.toReversed());
      const another = yield* key;
      yield* fs.writeFile(path, kept);
      const after = yield* key;
      const seen = { before, secret, missing, another, after };
      const closed = ({ seals }: typeof seen.before) => seals.reduce((sum, one) => sum + one.closed, 0);
      expect([seen.before, seen.missing, seen.another, seen.after].map(({ file }) => file)).toEqual([
        "same",
        "missing",
        "another",
        "same",
      ]);
      expect([closed(seen.before), closed(seen.after)]).toEqual([0, 1]);
      expect(kindsOf(seen.secret)).toContain("unreadable");
    }),
  );

  it.effect("tells why a plugin's account is not let in, and forgets the account while the plugin is off", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const plugins = yield* Plugins;
      const coding = PluginId.make("coding");
      const ref = yield* credential([]);
      const person = JSON.stringify({ login: "octocat", name: null, avatarUrl: null, isBot: false });
      yield* sql`
        INSERT INTO plugin_coding.accounts (kind, address, credential, name, person, problem, created_at)
        VALUES ('github', 'https://github.example', ${ref}, 'octocat', ${person}::text::jsonb, 'The token was refused', ${yield* now})
      `;
      const on = yield* secretOf(ref);
      yield* plugins.turn(coding, false);
      const off = yield* secretOf(ref);
      yield* plugins.turn(coding, true);
      const seen = { on, off };
      expect(needing(seen.on)).toMatchObject([{ kind: "GitHub account", problem: "The token was refused" }]);
      // Threads use the account, and none can while the credential is in no zone.
      expect(kindsOf(seen.on)).toEqual(["noZone", "refused"]);
      expect(needing(seen.off)).toEqual([]);
    }),
  );

  it.effect("knows every column that something may be sealed in", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ name: string }>`
        SELECT table_name || '.' || column_name AS name FROM information_schema.columns
        WHERE data_type = 'bytea' AND table_schema NOT IN ('pg_catalog', 'information_schema')
      `;
      const columns = rows.map(({ name }) => name);
      const sealed = yield* (yield* makeSealed()).columns;
      // This one is text, in the JSON of the archive.
      const ofBytes = sealed.filter((name) => name !== "machines.archive");
      expect(columns.toSorted()).toEqual([...ofBytes, ...NOT_SEALED].toSorted());
    }),
  );

  it.effect("says of what is only for a conversation whose it is, and finds nothing wrong with it", () =>
    Effect.gen(function* () {
      const { id } = yield* thread([yield* environment((yield* zone).id)]);
      yield* (yield* Threads).enqueue(id, {
        source: "user",
        text: "use this",
        credentials: [
          { _tag: "New", name: "only-here", value: { _tag: "Secret", value: "only-here-9f81kQ" }, zones: null },
        ],
      });
      const seen = { id, secret: yield* secretOf("loft/only-here") };
      expect(seen.secret).toMatchObject({ isOfThread: true, givenTo: [seen.id], zones: null, troubles: [] });
    }),
  );
});
