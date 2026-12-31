// @module-tag slow
// @module-tag database

import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { HostId } from "@loft/plugin-ssh/Host";
import { SshRpcs } from "@loft/plugin-ssh/SshRpcs";
import { sshHost } from "@loft/plugin-ssh/testing/NodeSshHosts";
import type { SshHost } from "@loft/plugin-ssh/testing/NodeSshHosts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, it } from "@effect/vitest";

import { askPlugin } from "./support/loft/openPage.ts";
import { screenOf } from "./support/loft/screenOf.ts";
import { LONGEST_START, makeSpawned } from "./support/loft/spawnedServer.ts";
import type { Process } from "./support/loft/spawnedServer.ts";

const hostsAt = (server: Process) => askPlugin(server.host, server.headers(), "ssh", SshRpcs);

/** A host with a password, one behind it with a key, and one behind that which asks for more than a password. */
const setUp = Effect.fnUntraced(function* (server: Process) {
  const { loft } = server;
  const { id: zoneId } = yield* loft["zones.create"]({ name: "here", settings: {} });
  const credential = Effect.fnUntraced(function* (
    name: string,
    value: Parameters<(typeof loft)["credentials.create"]>[0]["value"],
  ) {
    return yield* loft["credentials.create"]({ store: OWN_STORE, name, description: "", zones: NO_ZONE, value });
  });
  const login = (name: string, password: string) => credential(name, { _tag: "Login", username: "deploy", password });
  const key = yield* credential("web-key", { _tag: "NewSsh" });
  const publicKey = yield* loft["credentials.publicKey"]({ ref: CredentialRef.make("loft/web-key") });
  const gate = yield* sshHost("gate", { _tag: "Password", password: "first tide" });
  const web = yield* sshHost("web", { _tag: "Key", publicKey });
  const vault = yield* sshHost("vault", {
    _tag: "Answers",
    answers: [
      ["Password: ", "second tide"],
      ["Verification code: ", "123456"],
    ],
  });
  const ssh = yield* hostsAt(server);
  const jumpIds: Array<HostId> = [];
  const add = Effect.fnUntraced(function* (host: SshHost, ref: CredentialRef) {
    const { name, address, port } = host;
    const said = { user: "deploy", group: "Production", about: "", zones: onlyIn(zoneId) };
    const saved = yield* ssh.saveHost({
      ...said,
      id: null,
      name,
      address,
      port,
      credential: ref,
      jumpIds: [...jumpIds],
    });
    const shown = yield* Effect.flatMap(ssh.untrusted({ id: saved.id, isAnew: false }), Effect.fromNullishOr);
    expect(shown).toMatchObject({ hostId: saved.id, key: host.key() });
    yield* ssh.trust({ id: saved.id, key: shown.key });
    jumpIds.push(saved.id);
    return saved.id;
  });
  const ids = [
    yield* add(gate, yield* login("gate", "first tide")),
    yield* add(web, key),
    yield* add(vault, yield* login("vault", "second tide")),
  ] as const;
  return { gate, web, vault, ids, zoneId };
});

const shellIn = Effect.fnUntraced(function* (server: Process, tab: string) {
  const all = yield* (yield* hostsAt(server)).shells();
  return yield* Effect.map(Effect.fromNullishOr(all.find(({ id }) => id === tab)), ({ terminalId }) => terminalId);
});

/** What was written down for a sign-in, which has passwords in it. */
const waysLeft = Effect.fnUntraced(function* ({ dir }: Process) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readDirectory(`${dir}/data/plugins/ssh/ways`);
}, Effect.provide(NodeServices.layer));

it.live.each([
  // The new one is there before the old one goes.
  ["PostgreSQL", {}, true],
  // The old one has to end first, as only one can have the database.
  ["PGlite", { LOFT_DATABASE_URL: "" }, false],
] as const)(
  "a shell on a host goes on as another server takes the place of the one that opened it, with %s",
  ([, variables, isBeside]) =>
    Effect.gen(function* () {
      const old = yield* makeSpawned(variables);
      yield* old.start;
      const { gate, web, vault, ids } = yield* setUp(old);
      const tab = crypto.randomUUID();
      const { openShell } = yield* hostsAt(old);
      yield* openShell({ id: ids[2], tab, instead: null });
      const id = yield* shellIn(old, tab);
      const before = yield* screenOf(old.host, old.headers(), id);
      // The password has it by itself, and what only the person knows is asked there.
      yield* before.shows("Verification code:");
      expect(yield* waysLeft(old)).toEqual([id]);
      yield* before.type("123456");
      yield* before.shows("Welcome to vault");
      yield* before.type("before");
      yield* before.shows("1 before");
      const signedIn = [gate, web, vault].map(({ seen }) => seen.signedIn);
      expect(yield* waysLeft(old)).toEqual([]);

      const next = isBeside ? yield* old.beside : old;
      yield* isBeside ? Effect.andThen(next.start, old.stop) : Effect.andThen(old.stop, next.start);
      expect(yield* shellIn(next, tab)).toBe(id);
      const after = yield* screenOf(next.host, next.headers(), id);
      expect(yield* after.shows("1 before")).toContain("Welcome to vault");
      yield* after.type("after");
      yield* after.shows("2 after");
      expect([gate, web, vault].map(({ seen }) => seen.signedIn)).toEqual(signedIn);
      yield* after.type("exit");
      expect(yield* after.ends).toContain('"exitCode":7');
      yield* (yield* hostsAt(next)).closeShell({ tab });
      yield* next.leave;
    }).pipe(Effect.scoped),
  3 * LONGEST_START,
);

it.live(
  "a host behind one that asks for something by hand is looked at in the terminal, and trusted from then on",
  () =>
    Effect.gen(function* () {
      const server = yield* makeSpawned({ LOFT_DATABASE_URL: "" });
      yield* server.start;
      const { ids, zoneId } = yield* setUp(server);
      const cellar = yield* sshHost("Cellar", { _tag: "Password", password: "third tide" });
      const ssh = yield* hostsAt(server);
      const { loft } = server;
      const credential = yield* loft["credentials.create"]({
        store: OWN_STORE,
        name: "cellar",
        description: "",
        zones: NO_ZONE,
        value: { _tag: "Login", username: "deploy", password: "third tide" },
      });
      const { id } = yield* ssh.saveHost({
        id: null,
        name: cellar.name,
        address: cellar.address,
        port: cellar.port,
        user: "deploy",
        credential,
        jumpIds: ids,
        group: null,
        about: "",
        zones: onlyIn(zoneId),
      });
      const tab = crypto.randomUUID();
      const isTrusted = Effect.map(ssh.hosts(), (all) => all.find((host) => host.id === id)?.isTrusted);
      yield* ssh.openShell({ id, tab, instead: null });
      const terminalId = yield* shellIn(server, tab);
      const screen = yield* screenOf(server.host, server.headers(), terminalId);
      yield* screen.shows("Verification code:");
      yield* screen.type("123456");
      yield* screen.shows("SHA256:");
      yield* screen.shows("(yes/no");
      expect(yield* isTrusted).toBe(false);
      yield* screen.type("yes");
      yield* screen.shows("Welcome to Cellar");
      yield* isTrusted.pipe(waitUntil("a host that is trusted", (is) => is === true));
      yield* Effect.map(waysLeft(server), (left) => left.length).pipe(waitUntil("no files", (count) => count === 0));
      yield* ssh.closeShell({ tab });
      yield* server.leave;
    }).pipe(Effect.scoped),
  LONGEST_START * 2,
);
