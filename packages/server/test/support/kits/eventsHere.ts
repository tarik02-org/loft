import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import type { News } from "@loft/domain/Change";
import { NotFound } from "@loft/domain/error";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import type { Request as Asked } from "@loft/domain/Request";
import { resolve } from "@loft/domain/Settings";
import type { Layer as Said, Settings } from "@loft/domain/Settings";
import type { NewSubscription, Subscription } from "@loft/domain/Subscription";
import { projectOf } from "@loft/domain/testing/threads";
import { passing, waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import type { Happening, Item, ItemContent, Thread, ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { Requests } from "../../../src/access/Requests.ts";
import { Changes } from "../../../src/changes/Changes.ts";
import { Subscriptions } from "../../../src/events/Subscriptions.ts";
import { makeSubscriptions } from "../../../src/events/SubscriptionsLive.ts";
import { SubscriptionStore } from "../../../src/events/SubscriptionStore.ts";
import { SubscriptionStoreTest } from "../../../src/events/SubscriptionStoreTest.ts";
import { WorkspaceFiles } from "../../../src/files/WorkspaceFiles.ts";
import { History } from "../../../src/history/History.ts";
import type { Mark } from "../../../src/history/Mark.ts";
import { MarkStore } from "../../../src/history/MarkStore.ts";
import { ThreadRowsTest } from "../../../src/history/ThreadRowsTest.ts";
import { ThreadStore } from "../../../src/history/ThreadStore.ts";
import { ThreadStoreTest } from "../../../src/history/ThreadStoreTest.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { makeSite } from "../../../src/site/SiteLive.ts";
import { Site } from "../../../src/site/Site.ts";
import { Ceilings } from "../../../src/threads/Ceilings.ts";
import { HappeningStore } from "../../../src/threads/HappeningStore.ts";
import { HappeningStoreTest } from "../../../src/threads/HappeningStoreTest.ts";
import { PutAway } from "../../../src/threads/PutAway.ts";
import { ThreadEvents } from "../../../src/threads/ThreadEvents.ts";
import { Threads } from "../../../src/threads/Threads.ts";
import { makeServers } from "../fakes/McpServersTest.ts";
import { makeEventTracker } from "../fakes/mcpTracker.ts";
import { PLAIN } from "../plainThread.ts";
import { SecretsHere } from "./credentialsHere.ts";

export const titles = (happenings: ReadonlyArray<Happening>) =>
  happenings.map((one) => (one._tag === "Event" ? JSON.parse(one.data).title : one._tag));

const unasked = Effect.die(new Error("Nobody asks for this where it is about events"));
const Memory = Layer.mergeAll(ThreadStoreTest, HappeningStoreTest, SubscriptionStoreTest).pipe(
  Layer.provide(ThreadRowsTest),
);

/** What is around a server, for tests that change it. */
interface Around {
  /** Where MCP servers reach Loft; none if they do not. */
  readonly home?: string;
  readonly isReached?: () => boolean;
}

/**
 * Subscriptions without a server: the service as it is, over tables in memory, up to an MCP server that tells of issues.
 * What a thread is to be told is what waits for it: `wakes.test.ts` has how it is told. A server may end, and others go on
 * over the same tables.
 */
export const makeEventsHere = Effect.fnUntraced(function* ({ home, isReached = () => true }: Around = {}) {
  // Events have the time of the tracker, which goes by a real clock.
  yield* TestClock.setTime(Clock.Clock.defaultValue().currentTimeMillisUnsafe());
  const servers = makeServers();
  const tracker = yield* makeEventTracker(home === undefined ? {} : { receiver: home });
  const name = servers.add("tracker", tracker.url);
  const stores = yield* Layer.build(Memory);
  const [threads, happenings, store] = [
    Context.get(stores, ThreadStore),
    Context.get(stores, HappeningStore),
    Context.get(stores, SubscriptionStore),
  ];
  const projects = new Map<ProjectId, Project>();
  const items = new Map<ThreadId, ReadonlyArray<Item>>();
  const marks = new Map<ThreadId, Mark | null>();
  const files = new Map<string, Uint8Array>();
  /** Which projects each access from outside reaches. */
  const reached = new Map<string, ReadonlyArray<ProjectId>>();
  let requests: ReadonlyArray<Asked> = [];
  const away = new Set<ThreadId>();
  const putAways = yield* PubSub.unbounded<void>();
  const topics = yield* PubSub.unbounded<ReadonlyArray<News>>();
  /** Whoever begins to listen is told of all at first. */
  const told = Stream.unwrap(
    Effect.map(PubSub.subscribe(topics), (from) =>
      Stream.concat(
        Stream.make<ReadonlyArray<ReadonlyArray<News>>>(["turnedOff", "requests"]),
        Stream.fromSubscription(from),
      ),
    ),
  );

  const project = (id: ProjectId) =>
    Effect.suspend(() => {
      const found = projects.get(id);
      return found === undefined ? Effect.fail(new NotFound({ entity: "Project", id })) : Effect.succeed(found);
    });
  const parentsOf = (one: Project): ReadonlyArray<Project> => {
    const parent = one.parentId === null ? undefined : projects.get(one.parentId);
    return parent === undefined ? [] : [parent, ...parentsOf(parent)];
  };
  const Loft = Layer.mergeAll(
    Layer.succeedContext(stores),
    Layer.mock(Changes, { server: "here", topics: told, tell: () => Effect.void }),
    Layer.mock(PutAway, {
      among: (ids) => Effect.sync(() => new Map(ids.flatMap((id) => (away.has(id) ? [[id, "project" as const]] : [])))),
      changes: Stream.fromPubSub(putAways),
    }),
    Layer.mock(ThreadEvents, { publish: () => Effect.void }),
    Layer.mock(Threads, {
      get: (id) =>
        Effect.orDie(threads.get(id)).pipe(
          Effect.filterOrFail(
            (thread) => thread !== undefined,
            () => new NotFound({ entity: "Thread", id }),
          ),
        ),
      meta: (id) =>
        Effect.orDie(threads.meta(id)).pipe(
          Effect.filterOrFail(
            (thread) => thread !== undefined,
            () => new NotFound({ entity: "Thread", id }),
          ),
        ),
    }),
    Layer.mock(History, {
      itemsAfter: (id, position) => Effect.sync(() => (items.get(id) ?? []).filter((item) => item.position > position)),
    }),
    Layer.mock(MarkStore, { of: ({ threadId }) => Effect.sync(() => marks.get(threadId) ?? null) }),
    Layer.mock(Requests, { open: Effect.sync(() => requests) }),
    Layer.mock(Projects, {
      get: project,
      equipped: (id) =>
        Effect.map(project(id), (own) => {
          const layers: ReadonlyArray<Said> = [
            { source: { kind: "project", id, name: own.name }, settings: own.settings },
          ];
          const settings = resolve(layers);
          return {
            own,
            parents: parentsOf(own),
            environments: [],
            settings,
            layers,
            view: { zoneId: ZoneId.make("a-zone"), words: [], settings, attached: new Set<never>() },
          };
        }),
    }),
    Layer.mock(Ceilings, {
      under: (mark) =>
        Effect.sync(() =>
          mark === null
            ? undefined
            : {
                programs: mark.map((party) => party.name),
                projects: Effect.sync(() =>
                  [...projects.values()].filter(({ id }) => mark.every((party) => reached.get(party.id)?.includes(id))),
                ),
                acting: unasked,
                levelsIn: () => unasked,
                reachesZone: () => false,
                threads: () => unasked,
                items: () => unasked,
                way: () => unasked,
              },
        ),
    }),
    Layer.mock(WorkspaceFiles, {
      makeFolder: () => Effect.void,
      write: (_id, path, bytes) => Effect.sync(() => void files.set(path, bytes)),
    }),
    Layer.succeed(Site, {
      ...makeSite({ origin: home, port: 0 }),
      publicHome: home ?? null,
      isReached: Effect.sync(isReached),
    }),
    WithoutDatabase,
    NodeCrypto.layer,
    NodeServices.layer,
  );
  const Around = Layer.merge(SecretsHere, servers.layer).pipe(Layer.provideMerge(Loft));
  const around = yield* Layer.build(Around);

  const start = Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const server = Layer.effect(Subscriptions, makeSubscriptions()).pipe(
      // Its connections to MCP servers are its own.
      Layer.provide(Layer.fresh(servers.layer)),
      Layer.provide(Layer.succeedContext(around)),
    );
    const context = yield* Layer.buildWithScope(Layer.fresh(server), scope);
    return { ...Context.get(context, Subscriptions), stop: Scope.close(scope, Exit.void) };
  });

  const newProject = (more: Partial<Project> = {}) =>
    Effect.sync(() => {
      const id = ProjectId.make(crypto.randomUUID());
      const settings: Settings = { equipment: { "mcp/tracker": "on" }, ...more.settings };
      const made = projectOf(id, { ...more, settings });
      projects.set(id, made);
      return made;
    });
  const wanted = (more: Partial<NewSubscription> = {}): NewSubscription => ({
    server: name,
    event: "issue.opened",
    arguments: {},
    note: "Look at it",
    until: { events: null, at: null },
    ...more,
  });
  const untold = (id: ThreadId) =>
    Effect.orDie(
      Effect.map(happenings.untold(id), ({ fitting }) =>
        fitting.flatMap(({ happening }) => (happening === null ? [] : [happening])),
      ),
    );

  return {
    servers,
    tracker,
    store,
    happenings,
    files,
    start,
    /** With all that a server has. */
    changing: <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof Around>>) =>
      Effect.provideContext(effect, around),
    project: newProject,
    /** One that rests, in a project of its own if none is said. */
    thread: (more: { readonly projectId?: ProjectId } = {}) =>
      Effect.gen(function* () {
        const projectId = more.projectId ?? (yield* newProject()).id;
        const id = yield* threads.add({ ...PLAIN, title: "Tides", startedBy: null, projectId });
        return yield* Effect.flatMap(threads.get(id), Effect.fromNullishOr);
      }).pipe(Effect.orDie),
    subagentOf: ({ id }: Pick<Thread, "id">, callId: Parameters<typeof threads.addChild>[0]["callId"]) =>
      threads
        .addChild({ parentId: id, callId, title: "Pilot", choice: undefined })
        .pipe(
          Effect.flatMap(Effect.fromNullishOr),
          Effect.flatMap(threads.get),
          Effect.flatMap(Effect.fromNullishOr),
          Effect.orDie,
        ),
    setSettings: (id: ProjectId, settings: Settings) =>
      Effect.map(Effect.orDie(project(id)), (own) => void projects.set(id, { ...own, settings })),
    moveTo: (id: ProjectId, zoneId: ZoneId, parentId?: ProjectId) =>
      Effect.map(
        Effect.orDie(project(id)),
        (own) => void projects.set(id, { ...own, zoneId, parentId: parentId ?? own.parentId }),
      ),
    /** It goes with its threads. */
    removeProject: (id: ProjectId) => Effect.sync(() => void projects.delete(id)),
    /** Its project is settled, or not any more. */
    settle: ({ id }: Pick<Thread, "id">, isSettled = true) =>
      Effect.suspend(() => {
        if (isSettled) {
          away.add(id);
        } else {
          away.delete(id);
        }
        return PubSub.publish(putAways, undefined);
      }),
    /** What stands in a thread from now on. */
    says: ({ id }: Pick<Thread, "id">, ...contents: ReadonlyArray<ItemContent>) =>
      Effect.map(Clock.currentTimeMillis, (createdAt) => {
        const before = items.get(id) ?? [];
        items.set(id, [
          ...before,
          ...contents.map((content, index) => ({ position: before.length + index + 1, createdAt, content })),
        ]);
      }),
    /** All that is asked of the person now. */
    asks: (all: ReadonlyArray<Asked>) =>
      Effect.suspend(() => {
        requests = all;
        return PubSub.publish(topics, ["requests"]);
      }),
    /** Whose word stands behind what its agent does, and what that access reaches. */
    isWrittenTo: ({ id }: Pick<Thread, "id">, party: Mark[number], reaches: ReadonlyArray<ProjectId>) =>
      Effect.sync(() => {
        marks.set(id, [party]);
        reached.set(party.id, reaches);
      }),
    wanted,
    untold,
    /** What waits to be told to a thread, once there is so much. */
    heard: ({ id }: Pick<Thread, "id">, count: number) =>
      untold(id).pipe(
        passing("100 millis"),
        waitUntil(`${count} happenings for the thread`, (all) => all.length >= count),
      ),
    inState: (
      { list }: Pick<Subscriptions["Service"], "list">,
      { id }: Pick<Subscription, "id">,
      tag: Subscription["state"]["_tag"],
    ) =>
      Effect.map(list, (all) => all.find((one) => one.id === id && one.state._tag === tag)).pipe(
        passing("1 second"),
        waitForSome(`the subscription to be ${tag}`),
      ),
  };
});
