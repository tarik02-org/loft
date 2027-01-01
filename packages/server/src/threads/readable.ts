import { ask } from "@loft/database/Store";
import * as Tool from "@loft/engine/Tool";
import { inFamily } from "@loft/domain/projectTree";
import type { CallId } from "@loft/domain/CallId";
import type { Project, ProjectId } from "@loft/domain/Project";
import type { Fragment } from "@loft/domain/Reference";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import type { AccessCall } from "../access/Access.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { History } from "../history/History.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { isTold, mentionsWithin, projectsBeside, threadsBeside } from "../history/told.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "./Ceilings.ts";
import type { ToldOf } from "./Forwards.ts";
import { Threads } from "./Threads.ts";

/** The call that something is looked for by. */
export interface Asker {
  readonly threadId: Thread.ThreadId;
  readonly callId?: CallId;
}

/** Projects that an agent in one may read: its own, and those in its zone. It is told of no other. */
export const readableFrom = (projects: Projects["Service"], projectId: ProjectId) => {
  const found = (id: ProjectId) =>
    Effect.map(Effect.option(projects.get(id)), (project): Project | undefined => Option.getOrUndefined(project));
  return Effect.fnUntraced(function* (id: ProjectId) {
    const project = yield* found(id);
    if (project === undefined || id === projectId) {
      return project;
    }
    // Asked at each call, as one of them may be in another zone meanwhile.
    return project.zoneId === (yield* found(projectId))?.zoneId ? project : undefined;
  });
};

export const familyOf = Effect.fnUntraced(function* (projects: Projects["Service"], projectId: ProjectId) {
  const all = yield* projects.list;
  const own = all.find((one) => one.id === projectId);
  return new Set(
    all.filter((one) => own !== undefined && one.zoneId === own.zoneId && inFamily(own, one)).map((one) => one.id),
  );
});

/**
 * What an agent in a project reaches with a call: those projects and their threads, as far as whoever wrote to it from
 * outside reaches them too.
 */
export const makeReadable = Effect.fn("makeReadable")(function* (projectId: ProjectId) {
  const ceilings = yield* Ceilings;
  const threads = yield* Threads;
  const history = yield* History;
  const projects = yield* Projects;
  const readableProject = readableFrom(projects, projectId);

  const store = yield* ThreadStore;
  const familyItems = Effect.fnUntraced(function* (items: ReadonlyArray<Thread.Item>, family?: ReadonlySet<ProjectId>) {
    const ids = new Set(items.flatMap(({ content }) => threadsBeside(content)));
    if (ids.size === 0 && !items.some(({ content }) => projectsBeside(content).length > 0)) {
      return items;
    }
    const near = family ?? (yield* familyOf(projects, projectId));
    const found = ids.size === 0 ? [] : yield* ask(store.some([...ids]));
    const known = new Set(found.filter((one) => near.has(one.projectId)).map((one) => one.id));
    const reach = { thread: (id: Thread.ThreadId) => known.has(id), project: (id: ProjectId) => near.has(id) };
    return items.map((item) => ({ ...item, content: mentionsWithin(item.content, reach) }));
  });

  return {
    familyItems,
    /** Beside its own conversation, what can be found; none if nobody from outside wrote. */
    limits: Effect.fnUntraced(function* (call: Asker) {
      const ceiling = yield* ceilings.of(call);
      if (ceiling === undefined) {
        return undefined;
      }
      return { within: (yield* ceiling.projects).map(({ id }) => id), tell: ceiling.items };
    }),
    /** Of a thread, without what they say of others that are not reached. */
    items: Effect.fnUntraced(function* (
      items: ReadonlyArray<Thread.Item>,
      of: Thread.ThreadId,
      call: Asker,
    ): Effect.fn.Return<ReadonlyArray<Thread.Item>> {
      const ceiling = of === call.threadId ? undefined : yield* ceilings.of(call);
      return of === call.threadId
        ? items
        : yield* familyItems(ceiling === undefined ? items : yield* ceiling.items(items));
    }),
    /**
     * What may be handed on of the threads in reach; nothing said where that is all of it. An answer in its own conversation
     * quotes what stays elsewhere, with files that are not of this project: others are told of those as anywhere.
     */
    told: Effect.fnUntraced(function* (call: Asker): Effect.fn.Return<ToldOf | undefined> {
      const ceiling = yield* ceilings.of(call);
      return (of) =>
        Effect.fnUntraced(function* (items) {
          const isOwn = of === call.threadId && items.every(({ content }) => content._tag !== "Assistant");
          const told = ceiling === undefined || isOwn ? items : yield* ceiling.items(items);
          return of === call.threadId ? told : yield* familyItems(told);
        });
    }),
    /** Whether words at a place may be handed on or shown: of a thread in reach, what is told of it. */
    isTold: Effect.fnUntraced(function* (
      { threadId, position, path }: Pick<Fragment, "threadId" | "position" | "path">,
      call: Asker,
    ) {
      if (threadId === call.threadId || (yield* ceilings.of(call)) === undefined) {
        return true;
      }
      const item = (yield* history.itemsAround(threadId, position, 0, { anyVersion: true })).find(
        (one) => one.position === position,
      );
      return item !== undefined && isTold(item.content, path);
    }),
    project: Effect.fnUntraced(function* (id: ProjectId, call: Asker, to: "read" | "act" = "read") {
      const ceiling = yield* ceilings.of(call);
      // What is around it is what it works with, whoever wrote.
      if (ceiling === undefined || (id === projectId && to === "read")) {
        return yield* readableProject(id);
      }
      // Whether it may in its own, the level of the call says, and in what words it may not.
      const reached = yield* to === "act" && id !== projectId ? ceiling.acting : ceiling.projects;
      return reached.some((one) => one.id === id) ? yield* readableProject(id) : undefined;
    }),
    /** All in which it may start something. */
    projects: Effect.fnUntraced(function* (call: Asker) {
      const all = yield* projects.list;
      const zoneId = all.find(({ id }) => id === projectId)?.zoneId;
      const near = all.filter((one) => one.id === projectId || one.zoneId === zoneId);
      const ceiling = yield* ceilings.of(call);
      if (ceiling === undefined) {
        return near;
      }
      const reached = new Set((yield* ceiling.projects).map(({ id }) => id));
      const acting = new Set((yield* ceiling.acting).map(({ id }) => id));
      return near.filter(({ id }) => (id === projectId ? reached : acting).has(id));
    }),
    thread: Effect.fnUntraced(function* (id: Thread.ThreadId, call: Asker, to: "read" | "act" = "read") {
      const found = Option.getOrUndefined(yield* Effect.option(threads.get(id)));
      const thread = found === undefined || (yield* readableProject(found.projectId)) === undefined ? undefined : found;
      // Its own conversation, and its own subagents.
      if (thread !== undefined && (thread.id === call.threadId || thread.parent?.threadId === call.threadId)) {
        return thread;
      }
      const ceiling = yield* ceilings.of(call);
      if (thread === undefined || ceiling === undefined) {
        return thread;
      }
      const mayAct =
        to === "read" ||
        thread.projectId === projectId ||
        (yield* ceiling.acting).some((one) => one.id === thread.projectId);
      return mayAct ? (yield* ceiling.threads([thread]))[0] : undefined;
    }),
  };
});

export const SearchScope = Schema.optionalKey(
  Schema.Literals(["family", "everywhere"]).annotate({
    description:
      "This project, its parent, children and siblings by default. To ask to search the whole zone, use everywhere",
  }),
);

const gone = Tool.failed("The project or thread is no longer in reach. Try again.");
const scopeOf = (one: Project) => [one.zoneId, one.id, one.parentId];

export const makeFamilySearch = Effect.gen(function* () {
  const catalog = yield* Catalog;
  const access = yield* Access;
  const projects = yield* Projects;
  const threads = yield* Threads;

  return Effect.fnUntraced(function* (
    call: AccessCall,
    projectId: ProjectId,
    scope: typeof SearchScope.Type | undefined,
    detail: string,
  ) {
    const here = Effect.gen(function* () {
      const caller = yield* Effect.catchTag(threads.meta(call.threadId), "NotFound", () => gone);
      if (caller.projectId !== projectId) {
        return yield* gone;
      }
      return yield* Effect.catchTag(projects.get(projectId), "NotFound", () => gone);
    });
    const own = yield* here;
    if (scope === "everywhere") {
      const approvalScope = JSON.stringify(scopeOf(own));
      const zone = (yield* catalog.zones).find(({ id }) => id === own.zoneId);
      yield* access.check(call, {
        kind: "thread.search",
        target: own.zoneId,
        called: zone?.name || "This zone",
        detail,
        approvalScope,
      });
      if (approvalScope !== JSON.stringify(scopeOf(yield* here))) {
        return yield* gone;
      }
      return { zoneId: own.zoneId, family: undefined };
    }
    const family = yield* familyOf(projects, projectId);
    return { zoneId: own.zoneId, family };
  });
});

/** A link names one project or thread. A quotation in an answer has no call that could ask. */
export const makeFamilyRead = Effect.gen(function* () {
  const access = yield* Access;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const services = yield* Effect.context<Ceilings | History | Projects | Threads | ThreadStore>();

  return Effect.fnUntraced(function* (
    call: Asker,
    target: Thread.Thread | Project,
    recheck?: Array<Effect.Effect<void, Tool.ToolFailure>>,
  ) {
    if (call.threadId === target.id) {
      return;
    }

    const check = Effect.gen(function* () {
      const caller = yield* Effect.catchTag(threads.meta(call.threadId), "NotFound", () => gone);
      const own = yield* Effect.catchTag(projects.get(caller.projectId), "NotFound", () => gone);
      const readable = yield* Effect.provideContext(makeReadable(own.id), services);
      const thread = "projectId" in target ? target : undefined;
      if (thread !== undefined && (yield* readable.thread(thread.id, call))?.projectId !== thread.projectId) {
        return yield* gone;
      }
      const projectId = "projectId" in target ? target.projectId : target.id;
      const other =
        thread === undefined
          ? yield* readable.project(projectId, call)
          : yield* readableFrom(projects, own.id)(projectId);
      if (other === undefined) {
        return yield* gone;
      }
      return {
        isNear: inFamily(own, other),
        approvalScope: JSON.stringify([scopeOf(own), scopeOf(other), target.id]),
        other,
      };
    });

    const { isNear, approvalScope, other } = yield* check;
    const verify = Effect.gen(function* () {
      if ((yield* check).approvalScope !== approvalScope) {
        return yield* gone;
      }
    });
    recheck?.push(verify);
    if (isNear) {
      return;
    }
    if (call.callId === undefined) {
      return yield* gone;
    }

    yield* access.check(
      { threadId: call.threadId, callId: call.callId },
      {
        kind: "thread.read",
        target: target.id,
        called: ("projectId" in target ? target.title : other.name) || target.id,
        detail: "projectId" in target ? `Read a thread in ${other.name}` : `Read project ${other.name}`,
        approvalScope,
      },
    );
    yield* verify;
  });
});
