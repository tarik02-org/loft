import { TokenId } from "@loft/domain/Auth";
import type { Limits } from "@loft/domain/Auth";
import { ByHandId } from "@loft/domain/ByHand";
import type { ByHand } from "@loft/domain/ByHand";
import { CallId } from "@loft/domain/CallId";
import type { News } from "@loft/domain/Change";
import { EngineId } from "@loft/domain/Engine";
import { NotFound } from "@loft/domain/error";
import type { LevelId } from "@loft/domain/LevelId";
import { renderMention } from "@loft/domain/Mention";
import { ModelId } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { BASICS } from "@loft/domain/Permission";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { resolve } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { waitUntil } from "@loft/domain/testing/waiting";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import type { Item, Thread } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import { SaidByHand } from "../src/access/SaidByHand.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { accessLimitsTest } from "../src/auth/AccessLimitsTest.ts";
import type { Outsider } from "../src/auth/Auth.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Changes } from "../src/changes/Changes.ts";
import type { Signal } from "../src/changes/Changes.ts";
import { Engines } from "../src/engines/Engines.ts";
import { Equipment } from "../src/equipment/Equipment.ts";
import { History } from "../src/history/History.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { makeOutside } from "../src/outside/OutsideLive.ts";
import { Projects } from "../src/projects/Projects.ts";
import type { Equipped } from "../src/projects/Projects.ts";
import { Search } from "../src/search/Search.ts";
import { Resumes } from "../src/threads/Resumes.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import type { Start, LimitedStart, Started, LimitedResult } from "../src/threads/Threads.ts";

const ALL: ReadonlyArray<News> = ["projects", "threads"];
const ECHO: Model = {
  id: ModelId.make("demo/echo"),
  engine: EngineId.make("demo"),
  name: "Echo",
  vendor: "Demo",
  provider: "demo",
  efforts: ["medium"],
  defaultEffort: "medium",
  superseded: false,
  facts: {
    window: null,
    longestInput: null,
    longestAnswer: null,
    efforts: null,
    takes: null,
    makes: null,
    price: null,
  },
};
const START = { model: ECHO.id, effort: null, text: "Begin" };
const INSIDE = { name: "Annex", environments: [] };

const linkTo = (id: ThreadId, label: string) => renderMention({ kind: "thread", id, label });
const ofProjects = (word: ByHand["word"], projectId: ProjectId): ByHand => ({
  id: ByHandId.make(crypto.randomUUID()),
  thing: { _tag: "Own", what: "projects" },
  word,
  place: { _tag: "Project", projectId },
  endsAt: null,
  saidAt: 0,
});
const inProjects = (level: LevelId, ...projectIds: ReadonlyArray<ProjectId>): Limits => [
  { level, reach: { _tag: "Projects", projectIds } },
];

/** What programs outside get of projects and threads in memory, and what they have done there. */
const makeHere = Effect.gen(function* () {
  const projects = new Map<ProjectId, Project>();
  const threads = new Map<ThreadId, Thread>();
  /** What was said first in each. */
  const items = new Map<ThreadId, Item>();
  const accesses = new Map<TokenId, Limits | null>();
  /** What the person said on cards, for longer than once. */
  const byHand: Array<ByHand> = [];
  const told: Array<string> = [];
  const stopped: Array<ThreadId> = [];
  let isListening = 0;
  const topics = yield* PubSub.unbounded<ReadonlyArray<News>>();
  const signals = yield* PubSub.unbounded<Signal>();
  const tell = (...news: ReadonlyArray<News>) => PubSub.publish(topics, news);

  function start(...args: Start): Started;
  function start(...args: LimitedStart): LimitedResult;
  function start(...[origin, input]: Start | LimitedStart): LimitedResult {
    return Effect.sync(() => {
      if (origin !== "outside") {
        return expect.unreachable();
      }
      const { place, message, newId, most } = input;
      const within = "projectId" in place ? place.projectId : place.parentId;
      const before = [...threads.values()].filter(({ projectId }) => projectId === within);
      if (before.length >= most) {
        return "tooOften" as const;
      }
      if (newId !== undefined && threads.has(ThreadId.make(newId))) {
        throw new Error("There is a thread of this ID");
      }
      const inside = "projectId" in place ? undefined : projectOf(crypto.randomUUID(), place);
      if (inside !== undefined) {
        projects.set(inside.id, inside);
      }
      const projectId = inside?.id ?? within;
      const made = threadOf(newId ?? crypto.randomUUID(), { projectId, title: message.text });
      threads.set(made.id, made);
      return made;
    });
  }

  const around = Layer.mergeAll(
    accessLimitsTest(accesses),
    Layer.mock(Catalog, { levels: Effect.succeed([]) }),
    Layer.mock(SaidByHand, { list: Effect.succeed(byHand) }),
    Layer.mock(Equipment, { list: Effect.succeed([]), atFirst: () => Effect.succeed([]) }),
    Layer.mock(Changes, {
      server: "here",
      topics: Stream.unwrap(
        Effect.map(PubSub.subscribe(topics), (from) =>
          Stream.concat(Stream.succeed(ALL), Stream.fromSubscription(from)),
        ),
      ),
      signals: Effect.map(PubSub.subscribe(signals), (from) => {
        isListening += 1;
        return { next: PubSub.take(from) };
      }),
    }),
    Layer.mock(Projects, {
      list: Effect.sync(() => [...projects.values()]),
      saidIn: () => Effect.succeed([[BASICS]]),
      equipped: (id) =>
        Effect.gen(function* () {
          const own = projects.get(id) ?? (yield* new NotFound({ entity: "Project", id }));
          const source = { kind: "project", id, name: own.name } as const;
          const settings = resolve([{ source, settings: own.settings }]);
          const view = { zoneId: ZoneId.make("a-zone"), words: [], settings, attached: new Set<never>() };
          return { own, parents: [], environments: [], settings, layers: [], view } satisfies Equipped;
        }),
    }),
    Layer.mock(ThreadStore, {
      list: Effect.sync(() => [...threads.values()]),
      some: (ids) => Effect.sync(() => ids.flatMap((id) => threads.get(id) ?? [])),
    }),
    Layer.mock(Threads, {
      tell: (id, { text, wake = true }) =>
        Effect.sync(() => {
          told.push(`${id}: ${text}`);
          return wake;
        }),
      start,
    }),
    Layer.mock(ThreadEvents, {
      publish: () => Effect.void,
      after: () =>
        Stream.concat(
          Stream.make({ _tag: "Live", live: { partial: null, tools: [] } }, { _tag: "State", state: "idle" }),
          Stream.never,
        ),
    }),
    Layer.mock(AgentRunner, {
      wake: () => Effect.void,
      stop: (id) => Effect.sync(() => void stopped.push(id)),
    }),
    Layer.mock(Resumes, { cancel: () => Effect.void }),
    Layer.mock(Engines, { models: Effect.succeed([ECHO]) }),
    Layer.mock(History, {
      itemAt: (id) =>
        Effect.sync(() => {
          const item = items.get(id);
          return item && { item, branchId: BranchId.make("branch"), isCurrent: true };
        }),
      content: (id) =>
        Effect.sync(() => {
          const content = items.get(id)?.content;
          return { mediaType: "text/plain", text: content?._tag === "User" ? content.text : "" };
        }),
    }),
    Layer.mock(Search, {}),
  );
  const outside = yield* Effect.provide(makeOutside(), around);
  return {
    outside,
    projects,
    threads,
    items,
    byHand,
    told,
    stopped,
    tell,
    project: (more: Partial<Project> = {}) =>
      Effect.sync(() => {
        const project = projectOf(crypto.randomUUID(), more);
        projects.set(project.id, project);
        return project.id;
      }),
    thread: (projectId: ProjectId, more: Partial<Thread> = {}) =>
      Effect.sync(() => {
        const thread = threadOf(crypto.randomUUID(), { projectId, ...more });
        threads.set(thread.id, thread);
        return thread.id;
      }),
    /** Has a person change something of a project, which everybody hears of. */
    change: (id: ProjectId, more: Partial<Project>) =>
      Effect.andThen(
        Effect.sync(() => projects.set(id, { ...(projects.get(id) ?? projectOf(id)), ...more })),
        tell("projects"),
      ),
    access: (limits: Limits | null) =>
      Effect.sync((): Outsider => {
        const id = TokenId.make(crypto.randomUUID());
        accesses.set(id, limits);
        return { id, name: "Watchtower" };
      }),
    limit: ({ id }: Outsider, limits: Limits) =>
      Effect.andThen(
        Effect.sync(() => accesses.set(id, limits)),
        PubSub.publish(signals, { kind: "limited" }),
      ),
    /** Follows a thread as a program does, up to its end. */
    follow: Effect.fnUntraced(function* (who: Outsider, id: ThreadId) {
      const before = isListening;
      const isFollowing = yield* Latch.make();
      const following = yield* outside.events(who, id, null).pipe(
        Stream.runForEach(() => isFollowing.open),
        Effect.flip,
        Effect.forkChild,
      );
      yield* isFollowing.await;
      yield* Effect.sync(() => isListening).pipe(waitUntil("it to hear of other limits", (now) => now > before));
      return following;
    }),
  };
});
const idsOf = <Id>(all: ReadonlyArray<{ readonly id: Id }>) => all.map(({ id }) => id);

it.effect("reaches what is in its zones, for as long as it is there", () =>
  Effect.gen(function* () {
    const { access, change, outside, project, thread } = yield* makeHere;
    const [ours, theirs] = [ZoneId.make("ours"), ZoneId.make("theirs")];
    const [inOurs, inTheirs, moving] = [
      yield* thread(yield* project({ zoneId: ours })),
      yield* thread(yield* project({ zoneId: theirs })),
      yield* thread(yield* project({ zoneId: ours })),
    ];
    const who = yield* access([{ level: "colleague", reach: { _tag: "Zones", zoneIds: [ours] } }]);
    const reached = Effect.map(outside.threads(who, [inOurs, inTheirs, moving]), idsOf);
    expect(yield* reached).toEqual([inOurs, moving]);
    const { projectId } = yield* outside.thread(who, moving);
    yield* change(projectId, { zoneId: theirs });
    expect(yield* reached).toEqual([inOurs]);
    expect(idsOf(yield* outside.projects(who))).not.toContain(projectId);
  }),
);

it.effect("lists what is in reach, and says nothing of how it is set up or of what is above and beside it", () =>
  Effect.gen(function* () {
    const { access, outside, project, thread } = yield* makeHere;
    const above = yield* project({ name: "Covert operation" });
    const settings: Settings = { instructions: "how it is run" };
    const pier = yield* project({ name: "Pier", parentId: above, zoneId: ZoneId.make("harbour"), settings });
    const within = yield* project({ parentId: pier });
    const secret = yield* thread(above, { title: "The plans" });
    const from = { threadId: secret, callId: CallId.make("call"), isAwaited: false };
    const chosen = { settings: { eventWakesPerHour: 3 }, until: 1 };
    const mine = yield* thread(within, { settings: chosen, level: "full", startedBy: from });
    const who = yield* access(inProjects("read", pier));
    const projects = yield* outside.projects(who);
    expect(projects.map(({ id, parentId }) => [id, parentId])).toEqual([
      [pier, null],
      [within, pier],
    ]);
    expect(projects[0]).toMatchObject({ name: "Pier", environmentIds: [] });
    expect(projects[0]?.settings).toEqual({});
    const threads = yield* outside.threads(who);
    expect(idsOf(threads)).toEqual([mine]);
    expect(threads[0]?.startedBy).toBeNull();
    expect(threads[0]).not.toHaveProperty("settings");
    expect(threads[0]).not.toHaveProperty("level");
    // Without limits it is all there.
    expect(idsOf(yield* outside.threads(yield* access(null)))).toEqual([secret, mine]);
  }),
);

it.effect("says of what is out of reach what it says of what never was, and does nothing there", () =>
  Effect.gen(function* () {
    const { access, items, outside, project, projects, thread, threads, told, stopped } = yield* makeHere;
    const [mine, theirs] = [yield* project(), yield* project()];
    const secret = yield* thread(theirs);
    items.set(secret, { position: 1, createdAt: 0, content: { _tag: "User", text: "The plans" } });
    const heard: Array<string> = [];
    const who = yield* access(inProjects("colleague", mine));
    const about = (id: ThreadId, projectId: ProjectId) =>
      Effect.all([
        Effect.flip(outside.thread(who, id)),
        Effect.flip(outside.content(who, { threadId: id, position: 1, path: "/text" })),
        Effect.flip(
          Stream.runForEach(outside.events(who, id, null), ({ _tag }) => Effect.sync(() => heard.push(_tag))),
        ),
        Effect.flip(outside.tell(who, id, "hello")),
        Effect.flip(outside.stop(who, id)),
        Effect.flip(outside.start(who, { ...START, projectId })),
        Effect.flip(outside.startProject(who, { ...START, ...INSIDE, parentId: projectId })),
      ]);
    const [nobody, nowhere] = [ThreadId.make("nobody"), ProjectId.make("nowhere")];
    const never = yield* about(nobody, nowhere);
    expect(never).toMatchObject(never.map(() => ({ _tag: "NotFound" })));
    const words = (all: typeof never) => JSON.stringify(all.map((error) => [error._tag, error.message]));
    const said = words(yield* about(secret, theirs));
    expect(said.replaceAll(secret, nobody).replaceAll(theirs, nowhere)).toBe(words(never));
    expect([threads.size, projects.size, told, stopped, heard]).toEqual([1, 2, [], [], []]);
  }),
);

it.effect("does in each place what is said of the nearest one, and only reads in the others", () =>
  Effect.gen(function* () {
    const { access, outside, project, thread, threads, told, stopped } = yield* makeHere;
    const harbour = yield* project();
    const [pier, vault] = [yield* project({ parentId: harbour }), yield* project()];
    const [mine, below, other] = [yield* thread(harbour), yield* thread(pier), yield* thread(vault)];
    const who = yield* access([
      { level: "read", reach: { _tag: "Everywhere" } },
      ...inProjects("colleague", harbour),
      ...inProjects("read", pier),
    ]);
    expect(idsOf(yield* outside.threads(who))).toEqual([mine, below, other]);
    expect(idsOf(yield* outside.acting(who))).toEqual([harbour]);
    for (const [id, projectId] of [
      [below, pier],
      [other, vault],
    ] as const) {
      const refused = [
        yield* Effect.flip(outside.tell(who, id, "hello")),
        yield* Effect.flip(outside.stop(who, id)),
        yield* Effect.flip(outside.start(who, { ...START, projectId })),
        yield* Effect.flip(outside.startProject(who, { ...START, ...INSIDE, parentId: projectId })),
      ];
      const reads = { _tag: "Rejected", detail: "This access only reads there." };
      expect(refused).toMatchObject([reads, reads, reads, reads]);
    }
    expect([threads.size, told, stopped]).toEqual([3, [], []]);
    yield* outside.tell(who, mine, "hello");
    yield* outside.stop(who, mine);
    const started = yield* outside.start(who, { ...START, projectId: harbour });
    expect([told, stopped, started.projectId]).toEqual([[`${mine}: hello`], [mine], harbour]);
  }),
);

it.effect("says whether it may do more than read anywhere", () =>
  Effect.gen(function* () {
    const { access, outside, project } = yield* makeHere;
    const pier = yield* project();
    expect(yield* outside.mayAct(yield* access(inProjects("read", pier)))).toBe(false);
    expect(yield* outside.mayAct(yield* access([...inProjects("read", pier), ...inProjects("ask", pier)]))).toBe(true);
    expect(yield* outside.mayAct(yield* access(null))).toBe(true);
  }),
);

it.effect("goes by other limits at once, and ends what it follows that is out of reach then", () =>
  Effect.gen(function* () {
    const { access, follow, limit, outside, project, thread } = yield* makeHere;
    const [pier, vault] = [yield* project(), yield* project()];
    const [mine, other] = [yield* thread(pier), yield* thread(vault)];
    const [who, beside] = [yield* access(inProjects("colleague", pier)), yield* access(inProjects("read", pier))];
    const [following, staying] = [yield* follow(who, mine), yield* follow(beside, mine)];
    yield* limit(who, inProjects("read", vault));
    expect(yield* Fiber.join(following)).toMatchObject({ _tag: "NotFound", entity: "Thread" });
    expect(staying.pollUnsafe()).toBeUndefined();
    expect(idsOf(yield* outside.threads(who))).toEqual([other]);
    expect(yield* outside.mayAct(who)).toBe(false);
  }),
);

it.effect("ends what it follows once that is moved out of reach", () =>
  Effect.gen(function* () {
    const { access, change, follow, project, thread } = yield* makeHere;
    const [harbour, vault] = [yield* project(), yield* project()];
    const barge = yield* project({ parentId: harbour });
    const aboard = yield* thread(barge);
    const following = yield* follow(yield* access(inProjects("read", harbour)), aboard);
    yield* change(barge, { name: "The barge" });
    expect(following.pollUnsafe()).toBeUndefined();
    yield* change(barge, { parentId: vault });
    expect(yield* Fiber.join(following)).toMatchObject({ _tag: "NotFound", entity: "Thread" });
  }),
);

it.effect("tells of changes in reach and of no others, nor that there was one", () =>
  Effect.gen(function* () {
    const { access, change, limit, outside, project, tell, thread, threads } = yield* makeHere;
    const [harbour, vault] = [yield* project(), yield* project()];
    const barge = yield* project({ parentId: harbour });
    const [mine, aboard, secret] = [yield* thread(harbour), yield* thread(barge), yield* thread(vault)];
    const who = yield* access(inProjects("read", harbour));
    const all: Array<ReadonlyArray<News>> = [];
    const heard = (count: number) =>
      Effect.sync(() => [...all]).pipe(waitUntil(`${count} pieces of news`, ({ length }) => length >= count));
    yield* outside.changes(who).pipe(
      Stream.runForEach((news) => Effect.sync(() => all.push(news))),
      Effect.forkChild,
    );
    yield* heard(1);
    const rename = Effect.fnUntraced(function* (id: ThreadId, title: string) {
      threads.set(id, { ...(threads.get(id) ?? threadOf(id)), title });
      yield* tell({ topic: "threads", ids: [id] });
    });
    yield* rename(secret, "Another title");
    yield* change(vault, { name: "Another vault" });
    yield* rename(mine, "Ours");
    yield* heard(2);
    yield* change(harbour, { name: "The harbour" });
    yield* heard(3);
    // What it was told of is gone for it, so it reads both lists again.
    yield* change(barge, { parentId: vault });
    yield* heard(4);
    yield* limit(who, inProjects("read", vault));
    expect(yield* heard(5)).toEqual([
      ["projects", "threads"],
      [{ topic: "threads", ids: [mine] }],
      [{ topic: "projects", ids: [harbour] }],
      ["projects", "threads"],
      ["projects", "threads"],
    ]);
    expect(idsOf(yield* outside.threads(who))).toEqual([aboard, secret]);
  }),
);

it.effect("starts as many threads as the settings of the project allow, and one for the same request", () =>
  Effect.gen(function* () {
    const { access, outside, project, threads } = yield* makeHere;
    const pier = yield* project({ settings: { eventWakesPerHour: 2 } });
    const who = yield* access(inProjects("colleague", pier));
    const starting = { ...START, projectId: pier, newId: crypto.randomUUID() };
    const [one, again] = [yield* outside.start(who, starting), yield* outside.start(who, starting)];
    expect([one.id, again.id, threads.size]).toEqual([starting.newId, starting.newId, 1]);
    yield* outside.start(who, { ...START, projectId: pier });
    expect(yield* Effect.flip(outside.start(who, { ...START, projectId: pier }))).toMatchObject({
      reason: { _tag: "Unavailable" },
      detail: expect.stringContaining("Programs started 2 threads and projects in this project within an hour"),
    });
    expect(threads.size).toBe(2);
  }),
);

it.effect("starts no project where the person said never on a card, and goes by nothing that they allowed there", () =>
  Effect.gen(function* () {
    const { access, byHand, outside, project, projects } = yield* makeHere;
    const [pier, vault] = [yield* project(), yield* project()];
    const reads = yield* access(inProjects("read", pier));
    const who = yield* access(inProjects("colleague", pier));
    byHand.push(ofProjects("never", vault), ofProjects("allow", pier));
    const starting = { ...START, ...INSIDE, parentId: pier };
    expect(yield* Effect.flip(outside.startProject(reads, starting))).toMatchObject({ _tag: "Rejected" });
    yield* outside.startProject(who, starting);
    byHand.push(ofProjects("never", pier));
    expect(yield* Effect.flip(outside.startProject(who, starting))).toMatchObject({
      detail: expect.stringContaining("does not allow"),
    });
    expect(projects.size).toBe(3);
  }),
);

it.effect("takes no longer texts than an agent is to read", () =>
  Effect.gen(function* () {
    const { access, outside, project, thread, told } = yield* makeHere;
    const pier = yield* project();
    const mine = yield* thread(pier);
    const who = yield* access(inProjects("colleague", pier));
    const long = { reason: { _tag: "Invalid" }, detail: "A text can have 100000 characters at most." };
    const text = "x".repeat(100_001);
    expect(yield* Effect.flip(outside.tell(who, mine, text))).toMatchObject(long);
    expect(yield* Effect.flip(outside.start(who, { ...START, projectId: pier, text }))).toMatchObject(long);
    expect(told).toEqual([]);
    yield* outside.tell(who, mine, text.slice(1));
    expect(told).toHaveLength(1);
  }),
);

it.effect("offers the models that it could start a thread with somewhere", () =>
  Effect.gen(function* () {
    const { access, outside, project } = yield* makeHere;
    const [without, usual] = [yield* project({ settings: { providers: { demo: false } } }), yield* project()];
    const models = Effect.fnUntraced(function* (limits: Limits) {
      return idsOf(yield* outside.models(yield* access(limits)));
    });
    expect(yield* models(inProjects("colleague", without))).toEqual([]);
    expect(yield* models(inProjects("colleague", without, usual))).toEqual([ECHO.id]);
    // It starts none where it only reads.
    expect(yield* models(inProjects("read", usual))).toEqual([]);
  }),
);

it.effect("names nothing out of reach in what was said, and nobody who had a hand in a turn", () =>
  Effect.gen(function* () {
    const { access, items, outside, project, thread } = yield* makeHere;
    const [pier, vault] = [yield* project(), yield* project()];
    const [mine, secret] = [yield* thread(pier), yield* thread(vault)];
    const who = yield* access(inProjects("read", pier));
    const vaultLink = renderMention({ kind: "project", id: vault, label: "Covert operation" });
    const pierLink = renderMention({ kind: "project", id: pier, label: "Our pier" });
    const text = `As in ${linkTo(secret, "the plans")} of ${vaultLink}, ${linkTo(mine, "our own")} and ${pierLink}`;
    const said = { position: 1, createdAt: 0, content: { _tag: "User", text }, parts: [] } as const;
    items.set(mine, said);
    const [turn] = yield* outside.turns(who, [
      {
        ordinal: 1,
        first: 1,
        state: "done",
        startedAt: 0,
        endedAt: 1,
        usage: {},
        isShared: false,
        askedBy: [
          {
            id: TokenId.make("lighthouse"),
            name: "Lighthouse",
            limitsAt: { page: "security", row: "lighthouse" },
            isLifted: false,
          },
        ],
        levels: ["read"],
        context: null,
        items: [said],
      },
    ]);
    // Whole, as in its beginning.
    const whole = yield* outside.content(who, { threadId: mine, position: 1, path: "/text" });
    const words = JSON.stringify([turn, whole]);
    expect(whole.text).toContain("our own");
    expect(whole.text).toContain(pierLink);
    expect(JSON.stringify(turn)).toContain("our own");
    expect(words).toContain(mine);
    for (const hidden of [secret, "the plans", vault, "Covert operation", "Lighthouse", "levels"]) {
      expect(words).not.toContain(hidden);
    }
  }),
);
