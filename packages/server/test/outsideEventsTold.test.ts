import { TokenId } from "@loft/domain/Auth";
import { CallId } from "@loft/domain/CallId";
import type { News } from "@loft/domain/Change";
import { NotFound } from "@loft/domain/error";
import { mentionHref } from "@loft/domain/Mention";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { RequestId } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { BranchId } from "@loft/domain/Thread";
import type { Item, Thread, ThreadId } from "@loft/domain/Thread";
import type { JsonObject } from "@loft/mcp/McpContent";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { Requests } from "../src/access/Requests.ts";
import { Changes } from "../src/changes/Changes.ts";
import { History } from "../src/history/History.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { endedTurnStoreTest } from "../src/outside/EndedTurnStoreTest.ts";
import type { StoredTurn } from "../src/outside/EndedTurnStoreTest.ts";
import { Outside } from "../src/outside/Outside.ts";
import { makeOutsideEvents } from "../src/outside/outsideEvents.ts";

// What a program outside hears of threads, and that nothing tells it of what it does not reach. What it reaches is in
// `outsideRules.test.ts`.

const WHO = { id: TokenId.make("t1"), name: "Watchtower" };
const linkTo = ({ id }: Pick<Thread, "id">) => mentionHref({ kind: "thread", id });

const desk = Effect.gen(function* () {
  yield* TestClock.setTime(Date.UTC(2026, 0, 1, 12));
  const projects = new Map<ProjectId, Project>();
  const reached = new Set<ProjectId>();
  const threads = new Map<ThreadId, Thread>();
  const turns: Array<StoredTurn> = [];
  const items = new Map<BranchId, ReadonlyArray<Item>>();
  let requests: ReadonlyArray<Request> = [];
  const topics = yield* PubSub.unbounded<ReadonlyArray<News>>();
  const some = (ids: ReadonlyArray<ThreadId>) => ids.flatMap((id) => threads.get(id) ?? []);
  const isReached = ({ projectId }: Thread) => reached.has(projectId);

  const events = yield* makeOutsideEvents().pipe(
    Effect.provide(
      Layer.mergeAll(
        endedTurnStoreTest(turns),
        Layer.mock(Changes, { topics: Stream.fromPubSub(topics), server: "here" }),
        Layer.mock(History, {
          itemsOf: (id, after) => Effect.sync(() => (items.get(id) ?? []).filter(({ position }) => position > after)),
        }),
        Layer.mock(Requests, { open: Effect.sync(() => requests) }),
        Layer.mock(ThreadStore, { some: (ids) => Effect.sync(() => some(ids)) }),
        Layer.mock(Outside, {
          projects: () => Effect.sync(() => [...projects.values()].filter(({ id }) => reached.has(id))),
          threads: (_who, ids = [...threads.keys()]) => Effect.sync(() => some(ids).filter(isReached)),
          thread: (_who, id) =>
            Effect.suspend(() => {
              const found = some([id]).find(isReached);
              return found === undefined ? Effect.fail(new NotFound({ entity: "Thread", id })) : Effect.succeed(found);
            }),
        }),
      ),
    ),
  );
  const named = (name: string) => Effect.orDie(Effect.fromNullishOr(events.find((one) => one.name === name)));
  const newProject = (isInReach: boolean, parentId: ProjectId | null = null) =>
    Effect.sync(() => {
      const id = ProjectId.make(crypto.randomUUID());
      projects.set(id, projectOf(id, { parentId }));
      if (isInReach) {
        reached.add(id);
      }
      return id;
    });
  return {
    project: newProject,
    thread: (projectId: ProjectId, parent: Thread["parent"] = null) =>
      Effect.sync(() => {
        const thread = threadOf(crypto.randomUUID(), { projectId, title: "Tides", parent });
        threads.set(thread.id, thread);
        return { ...thread, branchId: BranchId.make(crypto.randomUUID()) };
      }),
    /** Its agent has answered, or broke down, a moment ago. */
    ends: Effect.fnUntraced(function* (
      thread: Thread & { readonly branchId: BranchId },
      text: string,
      state: "done" | "failed" = "done",
    ) {
      const { branchId, id: threadId, projectId, parent } = thread;
      const before = items.get(branchId) ?? [];
      const first = before.length + 1;
      const now = yield* Clock.currentTimeMillis;
      const said = { _tag: "Assistant", thinking: "", toolCalls: [] } as const;
      const answer = state === "done" ? { ...said, text, error: null } : { ...said, text: "", error: text };
      items.set(branchId, [
        ...before,
        { position: first, createdAt: now, content: { _tag: "User", text: "Go on" } },
        { position: first + 1, createdAt: now, content: answer },
      ]);
      const ordinal = turns.filter((turn) => turn.branchId === branchId).length + 1;
      const isOfSubagent = parent !== null;
      turns.push({ threadId, projectId, isOfSubagent, branchId, ordinal, first, state, endedAt: now });
      yield* TestClock.adjust("100 millis");
    }),
    asks: Effect.fnUntraced(function* ({ id: threadId }: Pick<Thread, "id">, target: string) {
      const createdAt = yield* Clock.currentTimeMillis;
      const [id, callId] = [RequestId.make(crypto.randomUUID()), CallId.make("call")];
      const action = { kind: "project.start", target, detail: "" } as const;
      requests = [...requests, { id, threadId, callId, ask: { _tag: "Approval", action }, answer: null, createdAt }];
      yield* TestClock.adjust("100 millis");
    }),
    tell: (...news: ReadonlyArray<News>) => PubSub.publish(topics, news),
    /** What there is after a place, once it is old enough to be told. */
    since: (name: string, input: JsonObject, cursor: string | null, most = 10) =>
      Effect.andThen(
        TestClock.adjust("2 seconds"),
        Effect.flatMap(named(name), (one) => one.since(WHO, input, cursor, most)),
      ),
    refusal: (name: string, input: JsonObject) => Effect.flatMap(named(name), (one) => one.refusal(WHO, input)),
    stirs: (name: string, input: JsonObject) => Effect.map(named(name), (one) => one.stirs(WHO, input)),
  };
});

it.effect("tells of what is in reach, one after the other, and not even by a place that there was something else", () =>
  Effect.gen(function* () {
    const { project, thread, ends, since } = yield* desk;
    const [mine, secret] = [yield* thread(yield* project(true)), yield* thread(yield* project(false))];
    const about = { thread: linkTo(mine) };
    yield* ends(mine, "before");
    const { cursor: begun, events } = yield* since("thread.ended", about, null);
    yield* ends(secret, "psst");
    const nothing = [
      yield* since("thread.ended", about, begun, 1),
      yield* since("thread.ended", {}, begun, 1),
      yield* since("thread.ended", { thread: linkTo(secret) }, begun, 1),
    ];
    yield* ends(mine, "one");
    yield* ends(secret, "psst");
    yield* ends(mine, "two");
    const first = yield* since("thread.ended", {}, begun, 1);
    const second = yield* since("thread.ended", {}, first.cursor, 1);
    const none = { events: [], cursor: begun, hasMore: false };
    expect(events).toEqual([]);
    expect(nothing).toEqual([none, none, none]);
    // Those in reach follow one another, with nothing between them.
    expect([first, second].map((all) => [all.events.map(({ data }) => data["text"]), all.hasMore])).toEqual([
      [["one"], true],
      [["two"], false],
    ]);
    for (const { cursor } of [first, second]) {
      expect(cursor).toContain(mine.branchId);
      expect(cursor).not.toContain(secret.branchId);
    }
    expect(first.events[0]?.id).not.toBe(second.events[0]?.id);
  }),
);

it.effect("tells how a turn ended by what was said in it, and of failures by themselves", () =>
  Effect.gen(function* () {
    const { project, thread, ends, since } = yield* desk;
    const mine = yield* thread(yield* project(true));
    const { cursor } = yield* since("thread.ended", {}, null);
    yield* ends(mine, "At six");
    yield* ends(mine, "The model is away", "failed");
    yield* ends(mine, "At noon");
    const all = yield* since("thread.ended", {}, cursor);
    const failed = yield* since("thread.failed", {}, cursor);
    expect(all.events.map(({ data }) => [data["state"], data["text"]])).toEqual([
      ["done", "At six"],
      ["failed", "The model is away"],
      ["done", "At noon"],
    ]);
    expect(all.events[0]?.data).toMatchObject({
      thread: linkTo(mine),
      title: "Tides",
      project: mentionHref({ kind: "project", id: mine.projectId }),
    });
    expect(failed.events.map(({ data }) => data["text"])).toEqual(["The model is away"]);
  }),
);

it.effect("tells of a project, and of those inside it if that is asked for", () =>
  Effect.gen(function* () {
    const { project, thread, ends, since } = yield* desk;
    const place = yield* project(true);
    const [near, inside, beside] = [
      yield* thread(place),
      yield* thread(yield* project(true, place)),
      yield* thread(yield* project(true)),
    ];
    const pilot = yield* thread(place, { threadId: near.id, callId: CallId.make("call") });
    const { cursor } = yield* since("thread.ended", {}, null);
    yield* Effect.forEach([near, inside, beside, pilot], (one) => ends(one, "Done"));
    const heard = (input: JsonObject) =>
      Effect.map(since("thread.ended", input, cursor), ({ events }) => events.map(({ data }) => data["thread"]));
    const link = mentionHref({ kind: "project", id: place });
    expect(yield* heard({ project: link })).toEqual([linkTo(near)]);
    expect(yield* heard({ project: link, inside: true })).toEqual([near, inside].map(linkTo));
    expect(yield* heard({})).toEqual([near, inside, beside].map(linkTo));
    // What a subagent does is for its own agent, unless it is the one that is meant.
    expect(yield* heard({ thread: linkTo(pilot) })).toEqual([linkTo(pilot)]);
  }),
);

it.effect("tells that a thread asks for something, and not for what by its name", () =>
  Effect.gen(function* () {
    const { project, thread, asks, since } = yield* desk;
    const place = yield* project(true);
    const [mine, secret] = [yield* thread(place), yield* thread(yield* project(false))];
    const pilot = yield* thread(place, { threadId: mine.id, callId: CallId.make("call") });
    yield* asks(mine, "Before");
    const { cursor } = yield* since("thread.asks", {}, null);
    yield* asks(secret, "Hidden");
    const nothing = yield* since("thread.asks", {}, cursor);
    yield* asks(mine, "Annex");
    // It waits for the person like all else.
    yield* asks(pilot, "Boat");
    const first = yield* since("thread.asks", {}, cursor, 1);
    const second = yield* since("thread.asks", {}, first.cursor, 1);
    expect(nothing).toEqual({ events: [], cursor, hasMore: false });
    expect([first, second].map(({ events, hasMore }) => [events.map(({ data }) => data), hasMore])).toMatchObject([
      [[{ thread: linkTo(mine), asks: "leave for project.start" }], true],
      [[{ thread: linkTo(pilot), asks: "leave for project.start" }], false],
    ]);
    expect(JSON.stringify([first, second])).not.toMatch(/Annex|Boat|Hidden/);
  }),
);

it.effect("refuses what is not there in the same words as what is out of reach", () =>
  Effect.gen(function* () {
    const { project, thread, refusal } = yield* desk;
    const [mine, secret] = [yield* thread(yield* project(true)), yield* thread(yield* project(false))];
    const ofThread = "There is no such thread, or you do not reach it";
    const ofProject = "There is no such project, or you do not reach it";
    expect([
      yield* refusal("thread.ended", { thread: linkTo(mine) }),
      yield* refusal("thread.ended", { thread: linkTo(secret) }),
      yield* refusal("thread.ended", { thread: mentionHref({ kind: "thread", id: "nobody" }) }),
      yield* refusal("thread.ended", { project: mentionHref({ kind: "project", id: secret.projectId }) }),
      yield* refusal("thread.ended", { project: mentionHref({ kind: "project", id: "nowhere" }) }),
    ]).toEqual([undefined, ofThread, ofThread, ofProject, ofProject]);
    expect(yield* refusal("thread.ended", { threat: "x" })).toContain("threat");
  }),
);

it.effect("has whoever listens look again only for what it is about, once that can be told", () =>
  Effect.gen(function* () {
    const { project, thread, stirs, tell } = yield* desk;
    const [mine, other] = [yield* thread(yield* project(true)), yield* thread(yield* project(true))];
    const heard = { one: 0, all: 0, asks: 0 };
    const counting = (name: keyof typeof heard, stream: Stream.Stream<void>) =>
      Effect.forkChild(
        Stream.runForEach(stream, () => Effect.sync(() => void (heard[name] += 1))),
        { startImmediately: true },
      );
    yield* counting("one", yield* stirs("thread.ended", { thread: linkTo(mine) }));
    yield* counting("all", yield* stirs("thread.ended", {}));
    yield* counting("asks", yield* stirs("thread.asks", {}));
    yield* tell({ topic: "threads", ids: [other.id] });
    const early = { ...heard };
    const counts = Effect.sync(() => ({ ...heard })).pipe(passing("500 millis"));
    const first = yield* counts.pipe(waitUntil("whoever hears of all to look", ({ all }) => all === 1));
    yield* tell({ topic: "threads", ids: [mine.id] }, "requests");
    const second = yield* counts.pipe(waitUntil("the others to look", ({ one, asks }) => one + asks === 2));
    expect(early).toEqual({ one: 0, all: 0, asks: 0 });
    expect(first).toEqual({ one: 0, all: 1, asks: 0 });
    expect(second).toMatchObject({ one: 1, asks: 1 });
  }),
);
