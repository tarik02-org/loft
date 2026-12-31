// A whole Loft: an environment that is a host of the plugin `ssh`, behind another one, and follows it.
// @module-tag database
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { sshHost } from "@loft/plugin-ssh/testing/NodeSshHosts";
import { hasSshd, sshdHere } from "@loft/plugin-ssh/testing/sshdHere";
import * as Effect from "effect/Effect";

import { makeMachine, setUpAsking } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";
import { answered, makeStandIns, visit } from "./support/kits/sshVisitKit.ts";

const machine = await forFile(makeMachine);
const server = await forFile(
  Effect.flatMap(makeStandIns, (programs) =>
    machine.start({ LOFT_LOCAL_ENVIRONMENT: "false", LOFT_LINK_DIR: programs }),
  ),
);
const { ask, headers } = await forFile(setUpAsking(server));

/** Asks the plugin, and has what it answers or how it fails. */
const ofSsh = Effect.fnUntraced(function* (tag: string, payload: unknown) {
  const { text } = yield* server.request("POST /api/plugins/ssh/rpc", { headers, body: { tag, payload } });
  return JSON.parse(text).exit;
});
const done = (tag: string, payload: unknown) =>
  Effect.flatMap(ofSsh(tag, payload), (exit) =>
    exit._tag === "Success" ? Effect.succeed(exit.value) : Effect.die(new Error(`${tag}: ${JSON.stringify(exit)}`)),
  );
/** Whether the environment answers, or why not. */
const statusOf = Effect.fnUntraced(function* (environmentId: string) {
  const { text } = yield* server.request("POST /api/rpc", {
    headers,
    body: { tag: "environments.status", payload: { environmentId } },
  });
  return JSON.stringify(JSON.parse(text).exit);
});

it.live.skipIf(!hasSshd)("is reached as the host is, also once that has another address, key or way", () =>
  Effect.gen(function* () {
    const { id: zoneId } = yield* ask("zones.create", { name: "Pier", settings: {} });
    const keyNamed = Effect.fnUntraced(function* (name: string) {
      yield* ask("credentials.create", {
        store: "loft",
        name,
        description: "",
        zones: NO_ZONE,
        value: { _tag: "NewSsh" },
      });
      return { ref: `loft/${name}`, publicKey: yield* ask("credentials.publicKey", { ref: `loft/${name}` }) };
    });
    const [first, second] = [yield* keyNamed("first"), yield* keyNamed("second")];
    const gate = yield* sshHost("gate", { _tag: "Key", publicKey: first.publicKey });
    const [old, next] = [yield* sshdHere(), yield* sshdHere()];
    yield* old.letIn(first.publicKey);
    yield* next.letIn(second.publicKey);

    const said = { address: "127.0.0.1", group: null, about: "", zones: onlyIn(zoneId) };
    const gateSaid = { ...said, name: "gate", port: gate.port, user: "deploy", credential: first.ref, jumpIds: [] };
    const { id: gateId } = yield* done("saveHost", { ...gateSaid, id: null });
    yield* done("trust", { id: gateId, key: gate.key() });
    const webSaid = {
      ...said,
      name: "web-1",
      port: old.port,
      user: old.user,
      credential: first.ref,
      jumpIds: [gateId],
    };
    const { id: row } = yield* done("saveHost", { ...webSaid, id: null });

    const made = yield* ask("environments.create", {
      name: "web",
      zones: onlyIn(zoneId),
      target: { _tag: "Ssh", host: "127.0.0.1", follows: { page: "ssh", row } },
    });
    // Nobody has looked at its key yet.
    expect(yield* statusOf(made.id)).toContain("UnknownHostKey");
    yield* done("trust", { id: row, key: old.key });
    expect(yield* statusOf(made.id)).toContain('"home"');
    expect(gate.seen.signedIn).toBeGreaterThan(0);
    // So does `loft ssh`, by the same way.
    const { text } = yield* server.request("POST /api/auth/tokens", {
      headers,
      body: { name: "loft on harbour", limits: null, days: null },
    });
    const { seen } = yield* visit(server.host, "web", { authorization: `Bearer ${JSON.parse(text).secret}` });
    yield* answered(seen);
    expect(seen).toMatchObject({ bytes: "SSH ", isOver: false });

    // Another machine in its place, with another key to it and of its own.
    yield* done("saveHost", { ...webSaid, id: row, port: next.port, credential: second.ref });
    expect(yield* statusOf(made.id)).toContain("ChangedHostKey");
    yield* done("trust", { id: row, key: next.key });
    yield* statusOf(made.id).pipe(waitUntil("the other machine", (status) => status.includes('"home"')));

    // What is said of the environment itself changes nothing of the way.
    const { id: environmentId, ...before } = (yield* ask("environments.list", null)).find(
      ({ id }: { readonly id: string }) => id === made.id,
    );
    expect(before.target).toMatchObject({ port: next.port, credential: second.ref, hostKey: next.key });
    yield* ask("environments.update", { ...before, environmentId, name: "website" });
    expect(yield* statusOf(made.id)).toContain('"home"');

    // Nobody types as Loft connects, so a host that asks is no way to an environment.
    yield* done("saveHost", { ...gateSaid, id: gateId, credential: null });
    expect(yield* statusOf(made.id)).toContain("gate has none in the keychain");
    yield* done("saveHost", { ...webSaid, id: row, port: next.port, credential: second.ref, jumpIds: [] });
    expect(yield* statusOf(made.id)).toContain('"home"');

    expect(JSON.stringify(yield* ofSsh("removeHost", { id: row }))).toContain(
      "web-1 is used as an environment (website)",
    );
    yield* ask("environments.remove", { environmentId });
    yield* done("removeHost", { id: row });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live.skipIf(!hasSshd)("is reached over several hosts, one behind the other, as its host says", () =>
  Effect.gen(function* () {
    const { id: zoneId } = yield* ask("zones.create", { name: "Harbour", settings: {} });
    const value = { _tag: "NewSsh" };
    yield* ask("credentials.create", { store: "loft", name: "over", description: "", zones: NO_ZONE, value });
    const credential = "loft/over";
    const publicKey = yield* ask("credentials.publicKey", { ref: credential });
    const said = { address: "127.0.0.1", credential, group: null, about: "", zones: onlyIn(zoneId), jumpIds: [] };
    const add = Effect.fnUntraced(function* (name: string, jumpIds: ReadonlyArray<string>) {
      const { key, letIn, port, user } = yield* sshdHere();
      yield* letIn(publicKey);
      const { id } = yield* done("saveHost", { ...said, id: null, name, port, user, jumpIds });
      yield* done("trust", { id, key });
      return { id, port };
    });
    // It answers nobody, and only the second one is reached through it.
    const { id: nowhere } = yield* done("saveHost", { ...said, id: null, name: "nowhere", port: 1, user: "deploy" });
    const one = yield* add("over-one", []);
    const two = yield* add("over-two", [nowhere]);
    const last = yield* add("over-last", [one.id, two.id]);
    const made = yield* ask("environments.create", {
      name: "far",
      zones: onlyIn(zoneId),
      target: { _tag: "Ssh", host: "127.0.0.1", follows: { page: "ssh", row: last.id } },
    });
    expect(yield* statusOf(made.id)).toContain('"home"');
    const targetOf = Effect.map(
      ask("environments.list", null),
      (all) => all.find(({ id }: { readonly id: string }) => id === made.id).target,
    );
    const ports = Effect.map(targetOf, ({ via = [] }) => via.map(({ port }: { readonly port: number }) => port));
    expect(yield* ports).toEqual([one.port, two.port]);

    // One that is removed is taken out of the way.
    yield* done("removeHost", { id: one.id });
    yield* ports.pipe(waitUntil("the way without it", (all) => all.length === 1));
    expect(yield* ports).toEqual([two.port]);
    expect(yield* statusOf(made.id)).toContain('"home"');
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
