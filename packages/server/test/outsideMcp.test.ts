// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { mentionHref } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ALL_ZONES } from "@loft/domain/Zones";
import type { ThreadId } from "@loft/domain/Thread";
import { connectHttp } from "@loft/mcp/connect";
import type { McpConnection } from "@loft/mcp/McpConnection";
import type { JsonObject } from "@loft/mcp/McpContent";
import type { McpEventItem } from "@loft/mcp/McpEvents";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import type { Server } from "./support/loft/apiServer.ts";
import { makeOutside, message, NOWHERE } from "./support/kits/outsideKit.ts";
import { forFile } from "./support/forFile.ts";
import { ofOwn } from "./support/policies.ts";

const { machine, owner, project, server, session, thread, token, turnAccess, within } = await forFile(makeOutside);

type Headers = Record<string, string>;
/** Another Loft, or any program that speaks MCP. */
const connect = (headers: Headers, at: Server = server) =>
  connectHttp({
    name: "loft",
    url: `http://${at.host}/mcp`,
    privateHosts: ["127.0.0.1"],
    authorization: { headers: Effect.succeed(headers) },
  });
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) => Effect.scoped(effect);

const call = Effect.fnUntraced(function* (connection: McpConnection, name: string, input: JsonObject = {}) {
  const outcome = yield* connection.callTool(name, input);
  if (outcome._tag !== "Done") {
    return yield* Effect.die(new Error("Loft asks for something"));
  }
  const { content, isError } = outcome.value;
  return { text: content.flatMap((part) => (part._tag === "Text" ? [part.text] : [])).join("\n"), isError };
});
const threadLink = (id: string) => mentionHref({ kind: "thread", id });
const projectLink = (id: string) => mentionHref({ kind: "project", id });
const sayIn = (threadId: ThreadId, text: string) =>
  Effect.orDie(owner["threads.send"]({ threadId, message: message(text) }));

const harbour = await forFile(project("Harbour"));
const pier = await forFile(project("Pier", harbour.id));
const vault = await forFile(project("Vault"));
const [mine, below, secret] = await forFile(
  Effect.gen(function* () {
    return [
      yield* thread(harbour, "a lighthouse of ours"),
      yield* thread(pier, "a lighthouse on the pier"),
      yield* thread(vault, "a lighthouse nobody knows"),
    ];
  }),
);

const status = Effect.fnUntraced(function* (headers: Headers) {
  return (yield* server.request("POST /mcp", { headers, body: { jsonrpc: "2.0", id: 1, method: "tools/list" } }))
    .status;
});

it.live("answers nobody but an access, and not a browser that is signed in", () =>
  Effect.gen(function* () {
    expect(yield* status({})).toBe(401);
    expect(yield* status({ authorization: "Bearer loft_wrong" })).toBe(401);
    expect(yield* status(session)).toBe(403);
    const { bearer } = yield* within(harbour.id);
    expect(yield* status({ ...bearer, origin: "https://evil.example" })).toBe(403);
  }),
);

it.live("offers what the level of the access goes as far as and nothing else, also to a client of before", () =>
  Effect.gen(function* () {
    const names = Effect.fnUntraced(function* (level: Parameters<typeof within>[1]) {
      const { bearer } = yield* within(harbour.id, level);
      const connection = connect(bearer);
      return yield* run(
        Effect.flatMap(connection, ({ tools }) => Effect.map(tools, (list) => list.tools.map(({ name }) => name))),
      );
    });
    const reading = ["list_projects", "read_mention", "read_thread", "search_threads", "wait_for_threads"];
    expect((yield* names("read")).toSorted()).toEqual(reading);
    expect((yield* names("ask")).toSorted()).toEqual(
      [...reading, "start_options", "start_project", "start_thread", "stop_thread", "tell_thread"].toSorted(),
    );
    const { bearer } = yield* within(harbour.id, "read");
    const old = yield* server.request("POST /mcp", {
      headers: { ...bearer, accept: "application/json, text/event-stream" },
      body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    });
    expect(old.text).toContain("read_thread");
    expect(old.text).not.toContain("stop_thread");
    // One without the right is not there, whoever knows its name.
    const refused = yield* run(
      Effect.flatMap(connect(bearer), (connection) =>
        Effect.exit(connection.callTool("stop_thread", { thread: threadLink(mine.id) })),
      ),
    );
    expect(JSON.stringify(refused)).not.toContain("Stopped");
  }),
);

it.live("says of each project whether it is only to read, and does no more there", () =>
  Effect.gen(function* () {
    const { bearer } = yield* token([
      { level: "colleague", reach: { _tag: "Projects", projectIds: [harbour.id] } },
      { level: "read", reach: { _tag: "Projects", projectIds: [vault.id] } },
    ]);
    const seen = yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        return {
          projects: (yield* call(loft, "list_projects")).text.split("\n"),
          told: yield* call(loft, "tell_thread", { thread: threadLink(secret.id), message: "Open the vault" }),
          stopped: yield* call(loft, "stop_thread", { thread: threadLink(secret.id) }),
          options: yield* call(loft, "start_options", { project: projectLink(vault.id) }),
        };
      }),
    );
    const lineOf = (id: string) => seen.projects.find((line) => line.includes(id));
    expect(lineOf(vault.id)).toMatch(/, only to read$/);
    expect(lineOf(harbour.id)).not.toContain("only to read");
    expect(seen.told).toEqual({ isError: true, text: expect.stringContaining("only reads there") });
    expect(seen.stopped).toEqual({ isError: true, text: expect.stringContaining("only reads there") });
    expect(seen.options.isError).toBe(true);
  }),
);

it.live("finds and reads what is in reach, and says of all else that it is not there", () =>
  Effect.gen(function* () {
    const { bearer } = yield* within(harbour.id, "read");
    const seen = yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        const read = (link: string) => call(loft, "read_mention", { link });
        return {
          projects: (yield* call(loft, "list_projects")).text,
          found: (yield* call(loft, "search_threads", { words: "lighthouse" })).text,
          thread: (yield* read(threadLink(below.id))).text,
          part: (yield* call(loft, "read_thread", { thread: threadLink(mine.id), position: 1 })).text,
          project: (yield* read(projectLink(pier.id))).text,
          secrets: [
            yield* read(threadLink(secret.id)),
            yield* call(loft, "read_thread", { thread: threadLink(secret.id), position: 1 }),
            yield* call(loft, "wait_for_threads", { threads: [threadLink(secret.id)] }),
          ],
          nothing: [
            yield* read(threadLink(NOWHERE)),
            yield* call(loft, "read_thread", { thread: threadLink(NOWHERE), position: 1 }),
            yield* call(loft, "wait_for_threads", { threads: [threadLink(NOWHERE)] }),
          ],
          vault: yield* read(projectLink(vault.id)),
        };
      }),
    );
    expect(seen.projects).toContain(projectLink(pier.id));
    expect(seen.projects).toContain("in Harbour");
    expect(seen.found).toContain(threadLink(mine.id));
    expect(seen.found).toContain(threadLink(below.id));
    expect(seen.thread).toContain("a lighthouse on the pier");
    // How it stands, and not where it works.
    expect(seen.thread).toMatch(/\n\nAt rest.*\.\nSaid last: /);
    expect(seen.thread).not.toContain("Works at");
    expect(seen.part).toContain("a lighthouse of ours");
    expect(seen.project).toContain(projectLink(below.projectId));
    for (const text of [seen.projects, seen.found]) {
      expect(text).not.toContain(secret.id);
      expect(text).not.toContain("Vault");
      expect(text).not.toContain("nobody knows");
    }
    expect(seen.secrets).toEqual(seen.nothing);
    expect(seen.secrets.every(({ isError }) => isError)).toBe(true);
    expect(seen.vault).toMatchObject({ isError: true });
  }),
);

it.live("leaves a note for the next turn under the same access without waking the thread", () =>
  Effect.gen(function* () {
    const { bearer, name } = yield* within(harbour.id);
    const other = yield* thread(harbour, "On the water");
    const link = threadLink(other.id);
    yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        const note = yield* call(loft, "tell_thread", { thread: link, message: "High tide", wake: false });
        expect(note).toMatchObject({ isError: false, text: expect.stringContaining("without waking") });
        const now = yield* call(loft, "wait_for_threads", { threads: [link], seconds: 0 });
        expect(JSON.parse(now.text)).toMatchObject([{ state: "done", text: expect.stringContaining("On the water") }]);
        yield* sayIn(other.id, "A turn for me");
        yield* call(loft, "wait_for_threads", { threads: [link] });
        yield* call(loft, "tell_thread", { thread: link, message: "Plan the crossing" });
        yield* call(loft, "wait_for_threads", { threads: [link] });
      }),
    );
    const { turns } = yield* owner["threads.turns"]({ threadId: other.id, before: 1000 });
    expect(
      turns
        .at(-1)
        ?.items.map(({ content }) => content)
        .filter(({ _tag }) => _tag === "User"),
    ).toMatchObject([{ text: "High tide", from: "outside", access: name }, { text: "Plan the crossing" }]);
  }),
);

it.live("writes to a thread under its name, and waits for the answer", () =>
  Effect.gen(function* () {
    const { bearer, name } = yield* within(harbour.id);
    const seen = yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        const sent = yield* call(loft, "tell_thread", {
          thread: threadLink(mine.id),
          message: "How high is the tide?",
        });
        return { sent, answer: yield* call(loft, "wait_for_threads", { threads: [sent.text] }) };
      }),
    );
    expect(seen.sent.text).toContain(`${threadLink(mine.id)}). It is at rest, and begins with this now.`);
    expect(JSON.parse(seen.answer.text)).toMatchObject([
      { thread: threadLink(mine.id), state: "done", text: expect.stringContaining("How high is the tide?") },
    ]);
    const { turns } = yield* owner["threads.turns"]({ threadId: mine.id, before: 1000 });
    const items = turns.flatMap((turn) => turn.items.map(({ content }) => content));
    expect(items).toContainEqual(
      expect.objectContaining({ _tag: "User", text: "How high is the tide?", from: "outside", access: name }),
    );
  }),
);
it.live("starts threads in a project in reach, as many as the settings allow within an hour, and stops them", () =>
  Effect.gen(function* () {
    const quay = yield* owner["projects.create"]({
      parentId: harbour.id,
      name: "Quay",
      settings: { eventWakesPerHour: 1, model: ModelId.make("demo/echo") },
    });
    const { bearer } = yield* within(harbour.id);
    const seen = yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        const start = (id: ProjectId, title: string) =>
          call(loft, "start_thread", { title, task: "Count the boats", project: projectLink(id) });
        const begun = yield* start(quay.id, "Boats");
        return {
          begun,
          answer: yield* call(loft, "wait_for_threads", { threads: [begun.text] }),
          again: yield* start(quay.id, "More boats"),
          beyond: yield* start(vault.id, "Secret boats"),
          stopped: yield* call(loft, "stop_thread", { thread: begun.text }),
        };
      }),
    );
    expect(seen.begun.isError).toBe(false);
    expect(JSON.parse(seen.answer.text)).toMatchObject([{ title: "Boats", state: "done" }]);
    expect(seen.again).toMatchObject({ isError: true, text: expect.stringContaining("Try again later") });
    expect(seen.beyond).toMatchObject({ isError: true });
    expect(seen.stopped.text).toContain("was not at work");
    const titles = (yield* owner["threads.list"]()).map(({ title }) => title);
    expect(titles).toContain("Boats");
    expect(titles).not.toContain("More boats");
    expect(titles).not.toContain("Secret boats");
  }),
);

it.live("says what can be started there, and starts it so", () =>
  Effect.gen(function* () {
    const { bearer } = yield* within(harbour.id);
    const seen = yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        const begin = (more: JsonObject) =>
          call(loft, "start_thread", { title: "Nets", task: "Count", project: projectLink(pier.id), ...more });
        const begun = yield* begin({ model: "echo", level: "read" });
        // Others here listen for threads that end.
        yield* call(loft, "wait_for_threads", { threads: [begun.text] });
        return {
          options: yield* call(loft, "start_options", { project: "pier" }),
          hidden: yield* call(loft, "start_options", { project: "vault" }),
          begun,
          beyond: yield* begin({ level: "full" }),
        };
      }),
    );
    expect(seen.options.text).toContain("demo/echo: ");
    expect(seen.options.text).toContain(projectLink(pier.id));
    // How a project is set up is nothing for a program outside.
    expect(seen.options.text).not.toContain("Environments");
    expect(seen.hidden).toMatchObject({ isError: true });
    expect(seen.hidden.text).not.toContain("Vault");
    expect(seen.begun.isError).toBe(false);
    expect(seen.beyond).toMatchObject({ isError: true, text: expect.stringContaining("Read") });
    const started = (yield* owner["threads.list"]()).find(({ title }) => title === "Nets");
    expect(started).toMatchObject({ model: "demo/echo", level: "read" });
  }),
);

it.live("starts projects inside one in reach, and works with what is in them", () =>
  Effect.gen(function* () {
    const settings = { instructions: "Mind the gap.", model: ModelId.make("demo/echo") };
    const quay = yield* owner["projects.create"]({ parentId: harbour.id, name: "Wharf", settings });
    const { bearer, name } = yield* within(quay.id);
    const seen = yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        const begin = (more: JsonObject) =>
          call(loft, "start_project", { name: "Crane", task: "Lift it", project: projectLink(quay.id), ...more });
        const begun = yield* begin({ level: "read" });
        const waited = yield* call(loft, "wait_for_threads", { threads: [begun.text] });
        const told = yield* call(loft, "tell_thread", { thread: begun.text, message: "And down again" });
        return {
          begun,
          waited,
          told,
          again: yield* call(loft, "wait_for_threads", { threads: [begun.text] }),
          listed: (yield* call(loft, "list_projects")).text,
          beyond: yield* begin({ project: projectLink(vault.id) }),
          nowhere: yield* begin({ project: projectLink(NOWHERE) }),
          further: yield* begin({ level: "full" }),
          machine: yield* begin({ environments: ["lighthouse"] }),
        };
      }),
    );
    const inside = (yield* owner["projects.list"]()).filter(({ parentId }) => parentId === quay.id);
    expect(inside).toMatchObject([{ name: "Crane", isNamed: true }]);
    const [crane] = inside;
    const begun = (yield* owner["threads.list"]()).find(({ projectId }) => projectId === crane?.id);
    expect(begun).toMatchObject({ title: "Crane", level: "read", model: "demo/echo", startedBy: null });
    expect(seen.begun).toMatchObject({ isError: false, text: expect.stringContaining(threadLink(begun?.id ?? "")) });
    expect(seen.begun.text).toContain(projectLink(crane?.id ?? ""));
    expect(JSON.parse(seen.waited.text)).toMatchObject([{ thread: threadLink(begun?.id ?? ""), state: "done" }]);
    expect(seen.told.isError).toBe(false);
    expect(JSON.parse(seen.again.text)).toMatchObject([{ text: expect.stringContaining("And down again") }]);
    expect(seen.listed).toContain(projectLink(crane?.id ?? ""));
    expect(seen.beyond).toEqual(seen.nowhere);
    expect([seen.beyond, seen.further, seen.machine].map(({ isError }) => isError)).toEqual([true, true, true]);
    expect(seen.machine.text).toBe('"lighthouse" cannot be handed over.');
    const { turns } = yield* owner["threads.turns"]({ threadId: begun?.id ?? mine.id, before: 1000 });
    expect(turns.flatMap(({ items }) => items.map(({ content }) => content))).toContainEqual(
      expect.objectContaining({ _tag: "User", text: "Lift it", from: "outside", access: name }),
    );
  }),
);

it.live("hands over environments of the project that it names, and says nothing of others", () =>
  Effect.gen(function* () {
    const yard = yield* project("Yard", harbour.id);
    const machineNamed = (name: string) =>
      owner["environments.create"]({ name, target: { _tag: "Ssh", host: name }, zones: ALL_ZONES });
    const [attached] = [yield* machineNamed("lantern"), yield* machineNamed("beacon")];
    yield* owner["projects.equip"]({ projectId: yard.id, attach: [attached.id] });
    const { bearer } = yield* within(yard.id);
    const seen = yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        const begin = (name: string, ...environments: ReadonlyArray<string>) =>
          call(loft, "start_project", { name, task: "Light it", project: projectLink(yard.id), environments });
        return [yield* begin("Wick", "lantern"), yield* begin("Lens", "beacon"), yield* begin("Lens", "nothing")];
      }),
    );
    expect(seen.map(({ text }) => text).slice(1)).toEqual([
      '"beacon" cannot be handed over.',
      '"nothing" cannot be handed over.',
    ]);
    const inside = (yield* owner["projects.list"]()).filter(({ parentId }) => parentId === yard.id);
    expect(inside).toMatchObject([{ name: "Wick", environmentIds: [attached.id] }]);
  }),
);

it.live("counts projects with the threads that it starts within an hour, where it started them", () =>
  Effect.gen(function* () {
    const settings = { eventWakesPerHour: 2, model: ModelId.make("demo/echo") };
    const slip = yield* owner["projects.create"]({ parentId: harbour.id, name: "Slip", settings });
    // One of the person's, where programs may start as many again.
    const shed = yield* owner["projects.create"]({ parentId: slip.id, name: "Shed", settings: {} });
    const { bearer } = yield* within(slip.id);
    const seen = yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        const there = { task: "Count the boats", project: projectLink(slip.id) };
        yield* thread(slip, "a thread of the person");
        return [
          yield* call(loft, "start_project", { name: "Hull", ...there }),
          yield* call(loft, "start_thread", { title: "Keel", ...there }),
          yield* call(loft, "start_project", { name: "Mast", ...there }),
          yield* call(loft, "start_thread", { title: "Sail", ...there }),
          yield* call(loft, "start_thread", { title: "Tar", ...there, project: projectLink(shed.id) }),
        ];
      }),
    );
    expect(seen.map(({ isError }) => isError)).toEqual([false, false, true, true, false]);
    expect(seen[2]?.text).toContain("Try again later");
    const names = (yield* owner["projects.list"]()).map((one) => one.name);
    expect(names).toContain("Hull");
    expect(names).not.toContain("Mast");
  }),
);

it.live("starts no project where a policy has the person asked, and leaves nothing of it", () =>
  Effect.gen(function* () {
    const dock = yield* project("Dock", harbour.id);
    yield* owner["policies.create"]({
      name: "Asks for projects",
      lines: [ofOwn("projects", "ask")],
      holds: [{ _tag: "Project", projectId: dock.id }],
    });
    const { bearer } = yield* within(dock.id);
    const came = yield* run(
      Effect.flatMap(connect(bearer), (loft) =>
        call(loft, "start_project", { name: "Gate", task: "Open it", project: projectLink(dock.id) }),
      ),
    );
    expect(came).toMatchObject({ isError: true, text: expect.stringContaining("wants to be asked") });
    expect((yield* owner["projects.list"]()).filter(({ parentId }) => parentId === dock.id)).toEqual([]);
  }),
);

/** What somebody hears until it is enough, once they listen. */
const hearing = Effect.fnUntraced(function* (
  loft: McpConnection,
  options: Parameters<McpConnection["events"]["subscribe"]>[0],
) {
  const heard: Array<McpEventItem> = [];
  const listening = yield* loft.events.subscribe(options).pipe(
    Stream.runForEach((item) => Effect.sync(() => heard.push(item))),
    Effect.exit,
    Effect.forkChild,
  );
  const until = (what: string, isSo: (all: ReadonlyArray<McpEventItem>) => boolean) =>
    Effect.succeed(heard).pipe(waitUntil(what, isSo));
  yield* until("the subscription to be taken", (all) => all.some(({ _tag }) => _tag === "Started"));
  return { heard, listening, until };
});
const threadsIn = (items: ReadonlyArray<McpEventItem>) =>
  items.flatMap((item) => (item._tag === "Event" ? [item.event.data["thread"]] : []));

it.live("tells another Loft when threads in reach are done, and of no others", () =>
  Effect.gen(function* () {
    const { bearer } = yield* within(harbour.id, "read");
    const heard = yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        expect((yield* loft.events.types).map(({ name }) => name)).toEqual([
          "thread.ended",
          "thread.failed",
          "thread.asks",
        ]);
        const ofPier = yield* hearing(loft, {
          name: "thread.ended",
          arguments: { project: projectLink(pier.id), inside: true },
        });
        const refused = yield* Effect.flip(
          Stream.runDrain(
            loft.events.subscribe({ name: "thread.ended", arguments: { thread: threadLink(secret.id) } }),
          ),
        );
        expect(JSON.stringify(refused)).toContain("no such thread");
        yield* sayIn(secret.id, "The vault is open");
        yield* sayIn(mine.id, "Not on the pier");
        yield* sayIn(below.id, "The lamp is lit");
        yield* ofPier.until("the end of the thread on the pier", (all) => threadsIn(all).length > 0);
        return ofPier.heard;
      }),
    );
    expect(new Set(threadsIn(heard))).toEqual(new Set([threadLink(below.id)]));
    expect(heard.find(({ _tag }) => _tag === "Event")).toMatchObject({
      event: { data: { state: "done", title: below.title, text: expect.stringContaining("The lamp is lit") } },
    });
  }),
);

it.live("goes on from where a listener was, also through another server", () =>
  Effect.gen(function* () {
    const { bearer } = yield* within(harbour.id, "read");
    const about = { name: "thread.ended", arguments: { thread: threadLink(below.id) } };
    const cursor = yield* run(
      Effect.gen(function* () {
        const { heard, until } = yield* hearing(yield* connect(bearer), { ...about, delivery: "Push" });
        yield* sayIn(below.id, "before");
        yield* until(
          "a position behind the first event",
          (all) =>
            all.slice(all.findIndex(({ _tag }) => _tag === "Event")).some(({ _tag }) => _tag === "Position") &&
            threadsIn(all).length > 0,
        );
        const last = heard.findLast((item) => item._tag === "Position");
        return last?._tag === "Position" ? last.cursor : "";
      }),
    );
    yield* sayIn(below.id, "nobody listens");
    const other = yield* machine.start();
    const heard = yield* run(
      Effect.gen(function* () {
        const later = yield* hearing(yield* connect(bearer, other), { ...about, cursor, delivery: "Poll" });
        yield* later.until("what happened meanwhile", (all) => threadsIn(all).length > 0);
        return later.heard;
      }),
    );
    yield* other.stop;
    const texts = heard.flatMap((item) => (item._tag === "Event" ? [JSON.stringify(item.event.data["text"])] : []));
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("nobody listens");
  }),
);

it.live("takes who comes back with a cursor at once, though nothing has happened, and tells them what does", () =>
  Effect.gen(function* () {
    const { bearer } = yield* within(harbour.id, "read");
    const about = { name: "thread.ended", arguments: { thread: threadLink(below.id) }, delivery: "Push" } as const;
    const heard = yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        const first = yield* hearing(loft, about);
        yield* first.until("a position", (all) => all.some(({ _tag }) => _tag === "Position"));
        const last = first.heard.findLast((item) => item._tag === "Position");
        yield* Fiber.interrupt(first.listening);
        const again = yield* hearing(loft, { ...about, cursor: last?._tag === "Position" ? last.cursor : "" });
        const before = threadsIn(again.heard);
        const at = Date.now();
        yield* sayIn(below.id, "Lights out");
        yield* again.until("the end of the turn", (all) => threadsIn(all).length > 0);
        return { before, took: Date.now() - at };
      }),
    );
    expect(heard.before).toEqual([]);
    // It looks by itself after a minute, so it was told.
    expect(heard.took).toBeLessThan(30_000);
  }),
);

it.live("tells of what threads ask the person, which it cannot answer", () =>
  Effect.gen(function* () {
    const { bearer } = yield* within(harbour.id);
    const asked = yield* run(
      Effect.gen(function* () {
        const loft = yield* connect(bearer);
        const { heard, until } = yield* hearing(loft, { name: "thread.asks" });
        yield* sayIn(mine.id, '! start_project {"name":"Annex","task":"Build it"}');
        yield* until("the thread to ask", (all) => threadsIn(all).length > 0);
        const { tools } = yield* loft.tools;
        expect(tools.map(({ name }) => name).filter((name) => /answer|approve|request/.test(name))).toEqual([]);
        yield* Effect.orDie(owner["threads.stop"]({ threadId: mine.id }));
        return heard.find((item) => item._tag === "Event");
      }),
    );
    expect(asked).toMatchObject({ event: { data: { asks: expect.stringContaining("project.start") } } });
  }),
);

it.live.each(["removed", "turned off"])("ends what an access listens to when it is %s", (what) =>
  Effect.gen(function* () {
    const [removed, other] = [yield* within(harbour.id, "read"), yield* within(harbour.id, "read")];
    const about = { name: "thread.ended", arguments: { thread: threadLink(below.id) }, delivery: "Push" } as const;
    const heard = yield* run(
      Effect.gen(function* () {
        const [gone, stays] = [
          yield* hearing(yield* connect(removed.bearer), about),
          yield* hearing(yield* connect(other.bearer), about),
        ];
        yield* what === "removed"
          ? server.request(`DELETE ${removed.path}`, { headers: session })
          : turnAccess(removed.id, true);
        yield* sayIn(below.id, "Lights out");
        yield* stays.until("the end of the turn", (all) => threadsIn(all).length > 0);
        return threadsIn(gone.heard);
      }),
    );
    expect(heard).toEqual([]);
    expect(yield* status(removed.bearer)).toBe(what === "removed" ? 401 : 503);
  }),
);

it.live("has events, and all tools for a token without limits", () =>
  Effect.gen(function* () {
    const { bearer } = yield* within(harbour.id);
    const all = yield* token(null);
    const seen = yield* run(
      Effect.gen(function* () {
        const [some, every] = [yield* connect(bearer), yield* connect(all.bearer)];
        return { isSupported: some.events.isSupported, tools: (yield* every.tools).tools.length };
      }),
    );
    expect(seen).toEqual({ isSupported: true, tools: 10 });
  }),
);
