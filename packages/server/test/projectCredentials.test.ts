// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { credentialNameOf, credentialRefOf, plainRef, refInProject } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import type { CredentialHome } from "@loft/domain/CredentialMove";
import { CredentialName } from "@loft/domain/Keychain";
import { McpServerName } from "@loft/domain/McpServer";
import { mentionHref } from "@loft/domain/Mention";
import { ModelId } from "@loft/domain/Model";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { now } from "@loft/database/time";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";

import { Requests } from "../src/access/Requests.ts";
import { deleteProject, removeForGood } from "../src/actions/deleteProject.ts";
import { makeProject } from "../src/actions/makeProject.ts";
import { previewMove } from "../src/actions/previewMove.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { GivenCredentials } from "../src/credentials/GivenCredentials.ts";
import type { CredentialValue } from "../src/credentials/value.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { ThreadServerStore } from "../src/mcp/ThreadServerStore.ts";
import { makePluginCredentials } from "../src/plugins/credentials.ts";
import { PluginRegistry } from "../src/registry/PluginRegistry.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedFor, environment, quiet, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { ofCredential, ofOwn, projectSays } from "./support/policies.ts";
import { tablesWith } from "./support/tablesWith.ts";
import { lastPosition, projectIn, startedBy } from "./support/threads.ts";
import { toldBy } from "./support/toldBy.ts";
import { use } from "./support/tools.ts";

const VALUE = "of-the-project-7Kq/Zx+31";
const SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const LOGIN: CredentialValue = { _tag: "Login", username: "mira", password: Redacted.make(VALUE) };
const HAS_NONE = "There are none for this conversation.";

let made = 0;
const newName = () => `harbour-db-${(made += 1)}`;
const keep = Effect.fnUntraced(function* (projectId: ProjectId, name = newName(), value = LOGIN) {
  const ref = refInProject(name, projectId);
  yield* (yield* Credentials).create({ ref, description: "", zones: NO_ZONE, projectId }, value);
  return ref;
});
/** A project with one above it, one inside it and one beside it, each with a thread. */
const family = Effect.gen(function* () {
  const { id: zoneId } = yield* zone;
  const above = yield* projectIn(zoneId, { name: "above" });
  const own = yield* projectIn(zoneId, { name: "own", parentId: above.id });
  const inside = yield* projectIn(zoneId, { name: "inside", parentId: own.id });
  const beside = yield* projectIn(zoneId, { name: "beside", parentId: above.id });
  const threads = yield* Threads;
  const threadOf = Effect.fnUntraced(function* (projectId: ProjectId) {
    const { id, projectId: its } = yield* thread([], projectId);
    // A new thread gets a project of its own, inside the one that it is begun in.
    expect((yield* threads.get(id)).projectId).toBe(its);
    return id;
  });
  return {
    zoneId,
    above: { ...above, thread: yield* threadOf(above.id) },
    own: { ...own, thread: yield* threadOf(own.id) },
    inside: { ...inside, thread: yield* threadOf(inside.id) },
    beside: { ...beside, thread: yield* threadOf(beside.id) },
  };
});
const listed = (id: ThreadId) => Effect.map(use(id, "list_credentials"), ({ text }) => text);
const isIn = (id: ThreadId, ref: string) => Effect.map(listed(id), (text) => text.includes(ref));
const show = (id: ThreadId, name: string) => use(id, "show_credentials", { credentials: [{ name }] });
const found = Effect.fnUntraced(function* (ref: string) {
  return (yield* (yield* Credentials).list).find((one) => one.ref === ref);
});
const move = Effect.fnUntraced(function* (ref: CredentialRef, to: CredentialHome) {
  return yield* (yield* makeKeychain()).move(ref, to);
});
const loses = Effect.fnUntraced(function* (ref: CredentialRef, to: CredentialHome) {
  const { loses: all } = yield* (yield* makeKeychain()).tryMove(ref, to);
  return all.map(({ kind, name }) => `${kind}: ${name}`).toSorted();
});
const toProject = (projectId: ProjectId): CredentialHome => ({ _tag: "Project", projectId });
const toZone = (...zoneIds: ReadonlyArray<ZoneId>): CredentialHome => ({ _tag: "Zones", zones: onlyIn(...zoneIds) });

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("a credential of a project", (it) => {
  it.effect("is there in the project and inside it, and nowhere above or beside it", () =>
    Effect.gen(function* () {
      const { above, own, inside, beside } = yield* family;
      const ref = yield* keep(own.id);
      expect(yield* listed(own.thread)).toContain(`- ${ref} (login, of this project alone)`);
      expect(yield* listed(inside.thread)).toContain(ref);
      for (const one of [above, beside]) {
        expect(yield* listed(one.thread)).toContain(HAS_NONE);
        expect((yield* use(one.thread, "find_login", {})).text).not.toContain(plainRef(ref));
      }
      expect((yield* use(inside.thread, "find_login", {})).text).toContain(ref);
    }),
  );

  it.effect("is elsewhere as one that does not exist, whatever it is asked for with", () =>
    Effect.gen(function* () {
      const { own, beside } = yield* family;
      const ref = yield* keep(own.id);
      for (const [tool, input] of [
        ["show_credentials", (name: string) => ({ credentials: [{ name }] })],
        ["reveal_credential", (name: string) => ({ name, reason: "I am curious" })],
      ] as const) {
        const answers = yield* Effect.forEach([ref, plainRef(ref), "loft/never-was"], (name) =>
          Effect.map(use(beside.thread, tool, input(name)), ({ text, isError }) => [text.replace(name, "it"), isError]),
        );
        expect(answers[0]).toEqual(answers[2]);
        expect(answers[1]).toEqual(answers[2]);
        expect(answers[2]?.[1]).toBe(true);
      }
      expect(yield* (yield* Requests).ofThread(beside.thread)).toEqual([]);
    }),
  );

  it.effect("keeps no name from others: each project and the zone can have one of the same", () =>
    Effect.gen(function* () {
      const { zoneId, own, beside } = yield* family;
      const name = newName();
      const ref = yield* keep(own.id, name);
      const makes = Effect.fnUntraced(function* (id: ThreadId, input: Record<string, string>) {
        const position = yield* lastPosition(id);
        const request = yield* askedFor(id, call("make_credential", { kind: "token", name, ...input }));
        yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
        return { ask: request.ask, result: resultOf(yield* settled(id, position)) };
      });
      const besideIt = yield* makes(beside.thread, { kept_for: "project" });
      const inZone = yield* makes(beside.thread, {});
      expect(besideIt.result?.text).toContain(refInProject(name, beside.id));
      expect(inZone.result?.text).toContain(`\`${credentialRefOf(name)}\``);
      // What the person is asked says for whom it is, and names it as the agent did.
      expect(JSON.stringify(besideIt.ask)).toContain("The project beside, and those inside it");
      expect(JSON.stringify(besideIt.ask)).not.toContain("~");
      expect(JSON.stringify(inZone.ask)).toContain("Zone: ");
      expect(yield* found(ref)).toMatchObject({ projectId: own.id, zones: NO_ZONE });
      expect(yield* found(credentialRefOf(name))).toMatchObject({ zones: onlyIn(zoneId) });
      // In the same project it is taken, and only there anybody is told so.
      const again = yield* use(beside.thread, "make_credential", { kind: "token", name, kept_for: "project" });
      expect(again).toMatchObject({ isError: true });
      expect(again.text).toContain(`called loft/${name} already`);
    }),
  );

  it.effect("is asked about and denied as one of a zone: being of the project is no leave", () =>
    Effect.gen(function* () {
      const { own } = yield* family;
      const ref = yield* keep(own.id);
      const request = yield* askedFor(own.thread, call("reveal_credential", { name: ref, reason: "To look" }));
      expect(request.ask).toMatchObject({ _tag: "Approval", action: { kind: "credential.reveal", target: ref } });
      yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
      yield* settled(own.thread, 0);
      yield* projectSays(own.id, ofCredential(ref, "never"));
      expect(yield* show(own.thread, ref)).toMatchObject({ isError: true });
    }),
  );

  it.effect("is kept by an agent only once the person agrees, and until then nobody has it", () =>
    Effect.gen(function* () {
      const { own, inside } = yield* family;
      const name = newName();
      const ref = refInProject(name, own.id);
      const input = { name, username: "mira", secret: "said-in-the-thread", kept_for: "project" };
      const position = yield* lastPosition(own.thread);
      const request = yield* askedFor(own.thread, call("save_credential", input));
      const meanwhile = yield* found(ref);
      yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
      yield* settled(own.thread, position);
      expect(meanwhile).toMatchObject({ zones: NO_ZONE });
      expect(meanwhile?.projectId).toBeUndefined();
      expect(yield* found(ref)).toMatchObject({ projectId: own.id, zones: NO_ZONE });
      expect(yield* isIn(own.thread, ref)).toBe(true);
      expect(yield* isIn(inside.thread, ref)).toBe(true);
      const inService = { service: "GitHub", secret: "said-in-the-thread", kept_for: "project" };
      expect(yield* use(own.thread, "save_credential", inService)).toMatchObject({ isError: true });
    }),
  );

  it.effect("goes with its project, and what comes and goes with the place is said before", () =>
    Effect.gen(function* () {
      const { own, inside, beside, zoneId } = yield* family;
      const { id: otherZone } = yield* zone;
      const [ownKey, ofBeside, ofInside] = [yield* keep(own.id), yield* keep(beside.id), yield* keep(inside.id)];
      const ofZone = credentialRefOf(newName());
      yield* (yield* Credentials).create({ ref: ofZone, description: "", zones: onlyIn(zoneId) }, LOGIN);
      const told = yield* previewMove(inside.id, beside.id);
      expect(told.credentials).toEqual({
        comes: [{ ref: ofBeside, projectId: beside.id }],
        goes: [{ ref: ownKey, projectId: own.id }],
      });
      const projects = yield* Projects;
      yield* projects.move(inside.id, beside.id);
      const listedNow = yield* listed(inside.thread);
      expect([ownKey, ofBeside, ofInside].map((ref) => listedNow.includes(ref))).toEqual([false, true, true]);
      expect((yield* show(inside.thread, ownKey)).isError).toBe(true);

      const top = yield* projectIn(otherZone, { name: "elsewhere" });
      const away = yield* previewMove(inside.id, top.id);
      expect(away.credentials).toEqual({
        comes: [],
        goes: expect.arrayContaining([
          { ref: ofBeside, projectId: beside.id },
          { ref: ofZone, projectId: null },
        ]),
      });
      // It is no thing that stays behind in the zone.
      expect(away.kept.stays).toEqual([]);
      yield* projects.move(inside.id, top.id);
      const there = yield* listed(inside.thread);
      expect([ofBeside, ofZone, ofInside].map((ref) => there.includes(ref))).toEqual([false, false, true]);
    }),
  );

  it.effect("is out of reach once its project is deleted, comes back with it, and is gone for good after that", () =>
    Effect.gen(function* () {
      const { own } = yield* family;
      const name = newName();
      const ref = yield* keep(own.id, name);
      const [credentials, uses] = [yield* Credentials, yield* CredentialUses];
      yield* uses.record(ref, { by: "copied" });
      const belongings = (yield* PluginRegistry).belongings;
      expect(yield* belongings.of([own.id])).toContainEqual({
        projectId: own.id,
        zoneId: null,
        count: 1,
        one: "credential",
        several: "credentials",
      });
      yield* deleteProject(own.id, "remove");
      expect(yield* found(ref)).toBeUndefined();
      expect(Result.isFailure(yield* Effect.result(credentials.read(ref)))).toBe(true);
      expect(Result.isFailure(yield* Effect.result(move(ref, toZone())))).toBe(true);
      yield* (yield* Projects).restore(own.id);
      expect(yield* found(ref)).toMatchObject({ projectId: own.id });
      expect(yield* credentials.read(ref)).toEqual(LOGIN);
      expect(yield* isIn(own.thread, ref)).toBe(true);
      yield* deleteProject(own.id, "remove");
      yield* removeForGood(own.id);
      const sql = yield* SqlClient.SqlClient;
      expect(yield* sql`SELECT name FROM credentials WHERE name LIKE ${`${name}%`}`).toEqual([]);
      expect(yield* sql`SELECT name FROM logins WHERE name LIKE ${`${name}%`}`).toEqual([]);
      expect(yield* sql`SELECT secret FROM credential_uses WHERE secret = ${ref}`).toEqual([]);
    }),
  );

  it.effect("is told of to the app as its project goes and comes back", () =>
    Effect.gen(function* () {
      const { id } = yield* projectIn((yield* zone).id, { name: "own" });
      yield* keep(id);
      const projects = yield* Projects;
      const gone = yield* toldBy(deleteProject(id));
      const back = yield* toldBy(projects.restore(id));
      expect(gone.heard).toContain("credentials");
      expect(back.heard).toContain("credentials");
    }),
  );

  it.effect("moves from a thread to its project, to zones and back, with all that it has", () =>
    Effect.gen(function* () {
      const { own, beside, zoneId } = yield* family;
      const { projectId } = yield* (yield* Threads).get(own.thread);
      const credentials = yield* Credentials;
      const passkey = {
        credentialId: "dGlkZQ",
        rpId: "shop.example.com",
        userHandle: "bWlyYQ",
        userName: "mira",
        privateKey: Redacted.make("a2V5LW9mLXRoZS1zaG9w"),
        counter: 0,
        createdAt: 1_760_000_000_000,
      };
      const name = newName();
      const first = credentialRefOf(name);
      const login = { code: Redacted.make(SEED), passkey };
      yield* credentials.create(
        { ref: first, description: "Of it", zones: NO_ZONE, threadId: own.thread, login },
        LOGIN,
      );
      yield* credentials.write(
        { ref: first, description: "Of it", zones: NO_ZONE },
        { ...LOGIN, password: Redacted.make("next") },
      );
      const shown = yield* show(own.thread, first);
      expect(shown.isError).toBe(false);
      const { createdAt } = (yield* found(first)) ?? {};

      const whole = Effect.fnUntraced(function* (ref: CredentialRef) {
        expect(yield* credentials.read(ref)).toEqual({ ...LOGIN, password: Redacted.make("next") });
        expect(yield* credentials.previous(ref)).toEqual(Redacted.make(VALUE));
        expect(yield* credentials.passkey(ref)).toEqual(passkey);
        expect((yield* credentials.codeNow(ref))?.code).toBeDefined();
        expect(yield* found(ref)).toMatchObject({ description: "Of it", createdAt });
      });
      const inProject = yield* move(first, toProject(projectId));
      expect(inProject).toBe(refInProject(name, projectId));
      yield* whole(inProject);
      expect(yield* found(first)).toBeUndefined();
      expect(yield* found(inProject)).toMatchObject({ projectId, threadId: null, zones: NO_ZONE });
      // The agent goes on with the name that it knew.
      expect((yield* show(own.thread, first)).isError).toBe(false);
      expect(yield* move(first, toProject(projectId))).toBe(inProject);

      const inZones = yield* move(inProject, toZone(zoneId));
      expect(inZones).toBe(first);
      yield* whole(first);
      expect(yield* found(first)).toMatchObject({ zones: onlyIn(zoneId) });
      expect(yield* isIn(beside.thread, first)).toBe(true);

      const back = yield* move(first, toProject(own.id));
      yield* whole(back);
      expect(yield* isIn(beside.thread, first)).toBe(false);
      expect(yield* tablesWith(VALUE)).toEqual([]);
    }),
  );

  it.effect("moves with what is said of it, and takes no name that is there", () =>
    Effect.gen(function* () {
      const { own, beside, zoneId } = yield* family;
      const name = newName();
      const ref = credentialRefOf(name);
      yield* (yield* Credentials).create({ ref, description: "", zones: onlyIn(zoneId) }, LOGIN);
      yield* projectSays(own.id, ofCredential(ref, "never"));
      const projects = yield* Projects;
      yield* projects.configure(own.id, { commits: { key: ref } });
      yield* projects.configure(beside.id, { commits: { key: ref } });
      const moved = yield* move(ref, toProject(own.id));
      expect(yield* show(own.thread, moved)).toMatchObject({ isError: true });
      expect((yield* projects.get(own.id)).settings.commits?.key).toBe(moved);
      expect((yield* projects.get(beside.id)).settings.commits?.key).toBe(ref);

      yield* (yield* Credentials).create({ ref, description: "", zones: NO_ZONE }, LOGIN);
      const keychain = yield* makeKeychain();
      expect((yield* keychain.tryMove(moved, toZone(zoneId))).problem).toContain("already");
      expect(yield* Effect.flip(move(moved, toZone(zoneId)))).toMatchObject({ reason: { _tag: "NameTaken" } });
      expect(yield* found(moved)).toMatchObject({ projectId: own.id });
    }),
  );

  it.effect("keeps whose account it is as it moves, and does not move while its token is renewed", () =>
    Effect.gen(function* () {
      const { own } = yield* family;
      const [credentials, sql] = [yield* Credentials, yield* SqlClient.SqlClient];
      const ref = credentialRefOf(newName());
      yield* credentials.create({ ref, description: "", zones: NO_ZONE }, LOGIN);
      yield* sql`
        INSERT INTO connections (name, service, address, method, login)
        VALUES (${credentialNameOf(ref)}, 'forge', 'https://forge.example', 'token', 'mira')
      `;
      const name = credentialNameOf(ref);
      yield* sql`
        UPDATE credentials SET renewal = gen_random_uuid(), renewal_until = ${yield* now} + interval '1 minute'
        WHERE name = ${name}
      `;
      expect(yield* Effect.flip(move(ref, toProject(own.id)))).toMatchObject({ reason: { _tag: "Unavailable" } });
      expect(yield* found(ref)).toBeDefined();
      yield* sql`UPDATE credentials SET renewal = NULL WHERE name = ${name}`;
      const moved = yield* move(ref, toProject(own.id));
      const [account] = yield* sql`SELECT login FROM connections WHERE name = ${credentialNameOf(moved)}`;
      expect(account).toEqual({ login: "mira" });
    }),
  );

  it.effect("says before a move who would lose it", () =>
    Effect.gen(function* () {
      const { own, beside, inside, zoneId } = yield* family;
      const name = newName();
      const ref = credentialRefOf(name);
      yield* (yield* Credentials).create({ ref, description: "", zones: ALL_ZONES }, LOGIN);
      const threads = yield* Threads;
      yield* (yield* Catalog).createEnvironment({
        name: `${name}-machine`,
        target: { _tag: "Ssh", host: "machine.example", credential: ref },
        zones: onlyIn(zoneId),
      });
      const uses = yield* CredentialUses;
      for (const one of [beside, inside]) {
        yield* threads.update(one.thread, { title: `works ${one.name} ${name}` });
        yield* uses.record(ref, { by: "command", at: "here", threadId: one.thread });
      }
      yield* (yield* ThreadServerStore).put({
        threadId: beside.thread,
        name: McpServerName.make("tides"),
        at: { _tag: "Address", url: "https://tides.example/mcp", isPrivate: false },
        credential: ref,
        callId: CallId.make("call-1"),
        seen: null,
      });
      const projects = yield* Projects;
      for (const one of [beside, inside]) {
        yield* projects.configure(one.id, { instructions: `The database opens with ${ref}.` });
      }
      expect(yield* loses(ref, toProject(own.id))).toEqual([
        `Environment: ${name}-machine`,
        "Instructions: beside",
        `MCP server tides of the thread: works beside ${name}`,
        `Thread: works beside ${name}`,
      ]);
      // Nothing was changed by asking.
      expect(yield* found(ref)).toMatchObject({ zones: ALL_ZONES });
      const servers = yield* ThreadServerStore;
      yield* servers.put({
        threadId: inside.thread,
        name: McpServerName.make("shore"),
        at: {
          _tag: "Command",
          environmentId: EnvironmentId.make(crypto.randomUUID()),
          command: "serve",
          folder: null,
          variables: {},
          credentials: { TOKEN: ref, OTHER: credentialRefOf("other") },
        },
        credential: null,
        callId: CallId.make("call-2"),
        seen: null,
      });
      const moved = yield* move(ref, toProject(own.id));
      // What still has it goes on with it, and what has lost it names what is not there.
      expect((yield* servers.ofThread(inside.thread))[0]?.at).toMatchObject({
        credentials: { TOKEN: moved, OTHER: "loft/other" },
      });
      expect((yield* servers.ofThread(beside.thread))[0]?.credential).toBe(ref);
      // One of the project in another zone than that loses it as well.
      const { id: otherZone } = yield* zone;
      expect(yield* loses(moved, toZone(otherZone))).toEqual([
        `MCP server shore of the thread: works inside ${name}`,
        `Thread: works inside ${name}`,
      ]);
      expect(yield* loses(moved, toZone(zoneId))).toEqual([]);
    }),
  );

  it.effect("comes with a message for the project, and for no other", () =>
    Effect.gen(function* () {
      const { own, above, beside } = yield* family;
      const threads = yield* Threads;
      const name = newName();
      const sent = (projectId: ProjectId) => ({
        _tag: "New" as const,
        name: CredentialName.make(name),
        value: { _tag: "Secret" as const, value: VALUE },
        zones: null,
        projectId,
      });
      const given = yield* GivenCredentials;
      const { projectId } = yield* threads.get(own.thread);
      const to = { id: own.thread, projectId };
      expect(yield* Effect.flip(given.give(to, [sent(beside.id)]))).toMatchObject({ reason: { _tag: "OutsideZone" } });
      expect(yield* found(refInProject(name, beside.id))).toBeUndefined();
      const [kept] = yield* given.give(to, [sent(above.id)]);
      expect(kept).toEqual({ ref: refInProject(name, above.id), kind: "secret" });
      expect(yield* listed(own.thread)).toContain("given to you here");
      expect(yield* isIn(beside.thread, name)).toBe(true);
      const ofBeside = yield* keep(beside.id);
      expect(yield* Effect.flip(given.give(to, [{ _tag: "Stored", ref: ofBeside }]))).toMatchObject({
        reason: { _tag: "OutsideZone" },
      });
      expect(yield* found(ofBeside)).toMatchObject({ projectId: beside.id });
    }),
  );

  it.effect("does not go to a thread that its agent starts in another project, also if it was given to it", () =>
    Effect.gen(function* () {
      const { own, beside } = yield* family;
      const ref = yield* keep(own.id);
      const threads = yield* Threads;
      const { projectId } = yield* threads.get(own.thread);
      yield* (yield* GivenCredentials).give({ id: own.thread, projectId }, [{ _tag: "Stored", ref }]);
      yield* projectSays(projectId, ofOwn("thread.send", "allow", beside.id));
      const starts = (to: ProjectId) =>
        Effect.gen(function* () {
          const project = mentionHref({ kind: "project", id: to });
          yield* say(own.thread, call("start_thread", { title: "Beside", task: "test", project, wait: false }));
          const all = yield* startedBy(own.thread);
          const { id } = yield* Effect.fromNullishOr(all.find((one) => one.projectId === to));
          yield* quiet(id, 0);
          return id;
        });
      const [there, here] = [yield* starts(beside.id), yield* starts(own.id)];
      expect(yield* listed(there)).toContain(HAS_NONE);
      expect(yield* show(there, ref)).toMatchObject({ isError: true });
      expect(yield* isIn(here, ref)).toBe(true);
    }),
  );

  it.effect("goes with no thread to another project", () =>
    Effect.gen(function* () {
      const { own, beside } = yield* family;
      const ref = yield* keep(own.id);
      yield* (yield* GivenCredentials).give({ id: own.thread, projectId: own.id }, [{ _tag: "Stored", ref }]);
      const threads = yield* Threads;
      const fork = yield* threads.fork(own.thread);
      expect(yield* isIn(fork.id, ref)).toBe(true);
      yield* (yield* Projects).move(fork.projectId, beside.id);
      expect(yield* isIn(fork.id, ref)).toBe(false);
    }),
  );

  it.effect("stays with its project as a thread of that becomes one of its own, which has it from above", () =>
    Effect.gen(function* () {
      const { own } = yield* family;
      const threads = yield* Threads;
      const { projectId: from } = yield* threads.get(own.thread);
      const { id: other } = yield* threads.start("user", {
        place: { projectId: from },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: "beside", attachmentIds: [] },
      });
      yield* (yield* AgentRunner).wake(other);
      yield* settled(other, 0);
      const ref = yield* keep(from);
      const { id: to } = yield* makeProject(other);
      const later = yield* keep(to);
      expect(yield* found(ref)).toMatchObject({ projectId: from });
      expect(yield* isIn(other, ref)).toBe(true);
      expect(yield* isIn(own.thread, ref)).toBe(true);
      expect(yield* isIn(own.thread, later)).toBe(false);
    }),
  );

  it.effect("serves nothing that is for whole zones", () =>
    Effect.gen(function* () {
      const { own } = yield* family;
      const ref = yield* keep(own.id);
      const ofPlugin = (yield* makePluginCredentials())("tides");
      const refused = [
        yield* Effect.flip(ofPlugin.read(ref)),
        yield* Effect.flip(ofPlugin.about(ref)),
        yield* Effect.flip(ofPlugin.agent(ref)),
      ];
      for (const { message } of refused) {
        expect(message).toContain("belongs to one project");
      }
      expect(yield* ofPlugin.isFor(ref, own.id)).toBe(false);
      // Whatever zones somebody says who does not know whose it is.
      yield* (yield* Credentials).write({ ref, description: "", zones: ALL_ZONES }, undefined);
      expect(yield* found(ref)).toMatchObject({ zones: NO_ZONE });
    }),
  );

  it.effect("is taken from a server that an agent has connected, once its project is elsewhere", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const above = yield* projectIn(zoneId, { name: "above" });
      const env = yield* environment(zoneId);
      const { id, projectId } = yield* thread([env], above.id);
      const ref = yield* keep(above.id, newName(), { _tag: "Secret", value: Redacted.make(VALUE) });
      const { pathname } = new URL(import.meta.resolve("@loft/mcp/testing/program"));
      const position = yield* lastPosition(id);
      const command = `"${process.execPath}" "${pathname}"`;
      const connect = call("connect_mcp", { name: "tides", command, folder: env.cwd, credentials: { TOKEN: ref } });
      const request = yield* askedFor(id, connect);
      yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
      yield* settled(id, position);
      yield* projectSays(projectId, { thing: { _tag: "Tools", category: "read" }, word: "allow" });
      const before = resultOf(yield* say(id, call("tides__where", {})));
      expect(before?.isError).toBe(false);
      yield* (yield* Projects).move(projectId, null);
      const after = resultOf(yield* say(id, call("tides__where", {})));
      expect(after).toMatchObject({ isError: true });
      expect(after?.text).toContain("is not there for this project any more");
    }),
  );
});
