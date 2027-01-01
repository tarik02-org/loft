import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CallId } from "@loft/domain/CallId";
import { NotFound, Rejected } from "@loft/domain/error";
import type { Project, ProjectId } from "@loft/domain/Project";
import { RequestId } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { waitUntil } from "@loft/domain/testing/waiting";
import { Person } from "@loft/plugin/server/Person";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import { Work } from "@loft/plugin/server/Work";
import type { BeginWork } from "@loft/plugin/server/Work";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Statement from "effect/sql/Statement";

import type { MemoryScope } from "../src/Memory.ts";
import { Dreaming } from "../src/server/Dreaming.ts";
import { makeDreaming } from "../src/server/DreamingLive.ts";
import { DreamStoreTest } from "../src/server/DreamStoreTest.ts";
import { MemoryStore } from "../src/server/MemoryStore.ts";
import { MemoryStoreTest } from "../src/server/MemoryStoreTest.ts";
import { made, stateOf, write } from "./memoryStoreContract.ts";

/** What a dream was begun with, and its thread. */
interface Begun extends Thread {
  readonly with: BeginWork;
}

/** Dreams without a Loft: memories, projects and threads in memory, whose agents are at it until a test settles them. */
export const makeDreamHost = Effect.gen(function* () {
  const projects = new Map<ProjectId, Project>();
  const zones = new Map<ZoneId, string>();
  /** Those where agents have no memory. */
  const silent = new Set<ProjectId>();
  let begun: ReadonlyArray<Begun> = [];
  let refusal: string | undefined;
  const settled = yield* PubSub.unbounded<ThreadId>();
  const asked = yield* SubscriptionRef.make<ReadonlyArray<Request>>([]);

  const known = (id: ProjectId) => Effect.orDie(Effect.fromNullishOr(projects.get(id)));
  const addProject = (more: Partial<Project>) => {
    const project = projectOf(crypto.randomUUID(), more);
    projects.set(project.id, project);
    return project;
  };
  const services = yield* Layer.build(
    Layer.effect(Dreaming, makeDreaming()).pipe(
      Layer.provideMerge(Layer.mergeAll(MemoryStoreTest, DreamStoreTest, WithoutDatabase)),
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(Projects, {
            list: Effect.sync(() => [...projects.values()]),
            zones: Effect.sync(() => [...zones].map(([id, name]) => ({ id, name, isUsual: false, settings: {} }))),
            hasPlugin: (id) => Effect.sync(() => id === null || !silent.has(id)),
            whereabouts: Effect.fnUntraced(function* (id) {
              const own = yield* known(id);
              const parents = own.parentId === null ? [] : [yield* known(own.parentId)];
              const zone = { id: own.zoneId, repositories: [], allRepositories: [], environments: [] };
              return { own, parents, zone };
            }),
          }),
          Layer.mock(Threads, {
            get: (id) =>
              Effect.suspend(() => {
                const found = begun.find((one) => one.id === id);
                return found === undefined
                  ? Effect.fail(new NotFound({ entity: "Thread", id }))
                  : Effect.succeed(found);
              }),
            line: () => {
              throw new Error("There is no database here");
            },
            isShown: () => {
              throw new Error("There is no database here");
            },
            zones: Statement.fragment([]),
            settled: Stream.fromPubSub(settled),
          }),
          Layer.mock(Work, {
            environmentsFor: () => Effect.succeed([]),
            begin: (work) =>
              Effect.suspend(() => {
                if (refusal !== undefined) {
                  return Effect.fail(new Rejected({ reason: { _tag: "TurnedOff" }, detail: refusal }));
                }
                const { place, title } = work;
                const above = "parentId" in place && place.parentId !== null ? projects.get(place.parentId) : undefined;
                const projectId =
                  "projectId" in place
                    ? place.projectId
                    : addProject({ parentId: place.parentId, ...(above && { zoneId: above.zoneId }) }).id;
                const thread = threadOf(crypto.randomUUID(), { projectId, title, state: "running" });
                begun = [...begun, { ...thread, with: work }];
                return Effect.succeed(thread.id);
              }),
          }),
          Layer.mock(Person, { asked: SubscriptionRef.changes(asked), linkTo: () => "" }),
        ),
      ),
    ),
  );
  const dreaming = Context.get(services, Dreaming);
  const memories = Context.get(services, MemoryStore);
  const steps = (...all: Parameters<typeof write>) =>
    Effect.orDie(Effect.provideService(write(...all), MemoryStore, memories));

  return {
    dreaming,
    projects,
    zone: (name: string) =>
      Effect.sync(() => {
        const id = ZoneId.make(crypto.randomUUID());
        zones.set(id, name);
        return id;
      }),
    /** With `null` in the zone of all that begin by themselves. */
    project: (given: ZoneId | null, name: string, { hasMemory = true } = {}) =>
      Effect.sync(() => {
        const { id, zoneId } = addProject({ name, ...(given !== null && { zoneId: given }) });
        if (!hasMemory) {
          silent.add(id);
        }
        return { id, scope: { _tag: "Project", zoneId, projectId: id } as const };
      }),
    /** Remembers so many things there. */
    remember: (word: string, scope: MemoryScope, count = 3) =>
      steps(Array.from({ length: count }, (_, at) => made(`${word}-${at}`, scope))),
    /** Changes one of them, as the agent of a thread does or a person. */
    change: Effect.fnUntraced(function* (name: string, by?: ThreadId) {
      const all = yield* Effect.orDie(memories.find({}));
      const { id, scope, version } = yield* Effect.orDie(Effect.fromNullishOr(all.find((one) => one.name === name)));
      yield* steps(
        [
          {
            memoryId: id,
            before: stateOf(name, scope, { version }),
            after: stateOf(name, scope, { version: version + 1, body: "Another word." }),
            mergedInto: null,
          },
        ],
        by === undefined ? {} : { by: { threadId: by, callId: CallId.make("change") } },
      );
    }),
    /** Has the server do what is due, until the test is over. */
    run: Effect.forkScoped(dreaming.work, { startImmediately: true }),
    begun: Effect.sync(() => begun),
    /** Waits until so many are at it, and gives them. */
    working: (count: number) =>
      Effect.sync(() => begun.filter(({ state }) => state === "running")).pipe(
        waitUntil(`${count} dreams at work`, (all) => all.length === count),
      ),
    /** Their agents have come to an end. */
    settle: (all: ReadonlyArray<Pick<Thread, "id">>) =>
      Effect.gen(function* () {
        begun = begun.map((one) =>
          all.some(({ id }) => id === one.id) ? Object.assign({}, one, { state: "idle" }) : one,
        );
        yield* Effect.forEach(all, ({ id }) => PubSub.publish(settled, id), { discard: true });
      }),
    /** Has these wait for the person, and no others. */
    ask: (...all: ReadonlyArray<Pick<Thread, "id">>) =>
      SubscriptionRef.set(
        asked,
        all.map(({ id }): Request => ({
          id: RequestId.make(id),
          threadId: ThreadId.make(id),
          callId: CallId.make("call"),
          ask: { _tag: "Visit", from: "tides", message: "Sign in", url: "https://tides.example" },
          answer: null,
          createdAt: 0,
        })),
      ),
    /** Why no thread can be begun from now on, or that it can be. */
    refuse: (why: string | undefined) =>
      Effect.sync(() => {
        refusal = why;
      }),
  };
});
