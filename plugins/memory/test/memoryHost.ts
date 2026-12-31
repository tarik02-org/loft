import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { EnvironmentId } from "@loft/domain/Environment";
import { NotFound } from "@loft/domain/error";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { projectOf } from "@loft/domain/testing/threads";
import type { Thread } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { Environments } from "@loft/plugin/server/Environments";
import { Projects } from "@loft/plugin/server/Projects";
import type { Whereabouts, ZonePlaces } from "@loft/plugin/server/Projects";
import { Work } from "@loft/plugin/server/Work";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { MemoryChange, MemoryScope } from "../src/Memory.ts";
import { context as told } from "../src/server/context.ts";
import { Memories } from "../src/server/Memories.ts";
import { makeMemories } from "../src/server/MemoriesLive.ts";
import type { MemoryStore } from "../src/server/MemoryStore.ts";
import { MemoryStoreTest } from "../src/server/MemoryStoreTest.ts";
import { tools } from "../src/server/tools.ts";

const NOWHERE = { repositories: [], allRepositories: [], environments: [] };

/** What an agent gives to remember something. */
export const fact = (name: string, more: Record<string, unknown> = {}) => ({
  name,
  description: `About ${name}`,
  type: "project",
  body: `All of ${name}.`,
  ...more,
});
/** The same as the person does it. */
export const created = (name: string, scope: MemoryScope, more: Partial<MemoryChange & { _tag: "Create" }> = {}) =>
  ({
    _tag: "Create",
    name,
    description: `About ${name}`,
    type: "project",
    body: `All of ${name}.`,
    scope,
    ...more,
  }) satisfies MemoryChange;

/** Memories with all that agents have for them. Projects, zones and what threads work in are only said here. */
export const makeMemoryHost = Effect.fnUntraced(function* (store: Layer.Layer<MemoryStore> = MemoryStoreTest) {
  const host = yield* makePluginHost("memory");
  const projects = new Map<ProjectId, { project: Project; places: Omit<ZonePlaces, "id"> }>();
  const zones = new Set<ZoneId>();
  const environments = new Map<EnvironmentId, ReadonlyArray<ZoneId>>();
  /** Whether a program outside has a hand in what agents do, which reaches nothing of what is kept. */
  let isForOutside = false;

  const known = (id: ProjectId) => Effect.fromNullishOr(projects.get(id));
  const whereabouts = (id: ProjectId): Effect.Effect<Whereabouts> =>
    Effect.gen(function* () {
      const { project, places } = yield* known(id);
      const parents: Array<Project> = [];
      for (let above = project.parentId; above !== null; above = parents.at(-1)?.parentId ?? null) {
        parents.push((yield* known(above)).project);
      }
      const { zoneId } = project;
      return { own: project, parents, zone: { id: zoneId, ...places } };
    }).pipe(Effect.orDie);

  const Around = Layer.mergeAll(
    WithoutDatabase,
    NodeCrypto.layer,
    store,
    Layer.mock(Projects, {
      whereabouts,
      list: Effect.sync(() => [...projects.values()].map(({ project }) => project)),
      zones: Effect.sync(() => [...zones].map((id) => ({ id, name: id, isUsual: false, settings: {} }))),
    }),
    Layer.mock(Environments, {
      get: (id) => {
        const zoneIds = environments.get(id);
        return zoneIds === undefined
          ? Effect.fail(new NotFound({ entity: "Environment", id }))
          : Effect.succeed({ id, name: id, target: { _tag: "Local" }, zones: onlyIn(...zoneIds) });
      },
    }),
    Layer.mock(Work, {
      reachOf: () =>
        Effect.sync(() => ({
          isForOutside,
          hasProject: () => !isForOutside,
          hasZone: () => !isForOutside,
          threads: () => Effect.succeed(new Set()),
          standing: null,
          standsBehind: () => Effect.succeed(!isForOutside),
        })),
    }),
  );
  const services = yield* Layer.build(
    Layer.merge(tools, told).pipe(
      Layer.provideMerge(Layer.effect(Memories, makeMemories())),
      Layer.provide(Around),
      Layer.provide(host.layer),
    ),
  );
  const memories = Context.get(services, Memories);

  /** All there are, by name, as the person sees them. */
  const kept = Effect.gen(function* () {
    const all = yield* Effect.forEach(yield* memories.find(""), ({ id }) => memories.get(id));
    return new Map(all.map((memory) => [memory.name, memory]));
  });
  const named = Effect.fnUntraced(function* (name: string) {
    return (yield* kept).get(name) ?? (yield* Effect.die(new Error(`There is no ${name}`)));
  });
  const use = (thread: Thread, name: string, input: object) => host.use(thread, `memory__${name}`, input);
  const textOf = Effect.fnUntraced(function* (...args: Parameters<typeof use>) {
    const { text, isError } = yield* use(...args);
    return isError ? yield* Effect.die(new Error(text)) : text;
  });

  return {
    ...host,
    memories,
    kept,
    named,
    seen: (name: string) => Effect.map(named(name), ({ id, version }) => ({ id, version })),
    zone: Effect.sync(() => {
      const id = ZoneId.make(crypto.randomUUID());
      zones.add(id);
      return id;
    }),
    environment: (...zoneIds: ReadonlyArray<ZoneId>) =>
      Effect.sync(() => {
        const id = EnvironmentId.make(crypto.randomUUID());
        environments.set(id, zoneIds);
        return id;
      }),
    /** A thread of a new project, which works in these places of its zone. */
    threadIn: Effect.fnUntraced(function* (
      zoneId: ZoneId,
      {
        name = "p",
        parentId = null,
        ...places
      }: Partial<Omit<ZonePlaces, "id"> & Pick<Project, "name" | "parentId">> = {},
    ) {
      const id = ProjectId.make(crypto.randomUUID());
      projects.set(id, { project: projectOf(id, { name, parentId, zoneId }), places: { ...NOWHERE, ...places } });
      return yield* host.thread({ projectId: id });
    }),
    /** Has a project be in another zone from now on. */
    move: (id: ProjectId, zoneId: ZoneId) =>
      Effect.map(Effect.orDie(known(id)), ({ project, places }) => {
        projects.set(id, { project: { ...project, zoneId }, places });
      }),
    /** Has a project be deleted, and answers with what restores it. */
    remove: (id: ProjectId) =>
      Effect.map(Effect.orDie(known(id)), (one) => {
        projects.delete(id);
        return Effect.sync(() => void projects.set(id, one));
      }),
    fromOutside: Effect.sync(() => {
      isForOutside = true;
    }),
    use,
    textOf,
    save: (thread: Thread, name: string, more?: Record<string, unknown>) => textOf(thread, "save", fact(name, more)),
    /** What a call asks the person about, by its target, or why it cannot be. */
    asksAbout: (thread: Thread, name: string, input: object) =>
      host.intended(thread, `memory__${name}`, input, isForOutside).pipe(
        Effect.map((all) => all.map(({ target }) => target)),
        Effect.catchTag("ToolFailure", ({ message }) => Effect.succeed([message])),
      ),
    /** What an agent is told of memory before a message. */
    listOf: Effect.fnUntraced(function* (thread: Thread) {
      const [list] = yield* host.toldAt(thread, "list", { where: yield* whereabouts(thread.projectId), isForOutside });
      return yield* Effect.orDie(Effect.fromNullishOr(list));
    }),
    apply: (message: string, ...changes: ReadonlyArray<MemoryChange>) => memories.apply({ message, changes }),
  };
});
