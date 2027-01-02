import * as Tool from "@loft/engine/Tool";
import { inFamily } from "@loft/domain/projectTree";
import type { Project, ProjectId } from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import type { AccessCall } from "../access/Access.ts";
import { Catalog } from "../catalog/Catalog.ts";
import type { History } from "../history/History.ts";
import type { ThreadStore } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import type { Ceilings } from "../threads/Ceilings.ts";
import { Threads } from "../threads/Threads.ts";
import { familyOf, makeReadable, readableFrom } from "../threads/readable.ts";
import type { Asker } from "../threads/readable.ts";

export const SearchScope = Schema.optionalKey(
  Schema.Literals(["family", "everywhere"]).annotate({
    description:
      "This project, its parent, children and siblings by default. To search the whole zone, which the person may be asked about, use everywhere",
  }),
);

const gone = Tool.failed("The project or thread is no longer in reach. Try again.");
const scopeOf = (one: Project) => [one.zoneId, one.id, one.parentId];

export const makeFamilySearch = Effect.fn("makeFamilySearch")(function* () {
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
      const approvalScope = JsonText.of(scopeOf(own));
      const zone = (yield* catalog.zones).find(({ id }) => id === own.zoneId);
      yield* access.check(call, {
        kind: "thread.search",
        target: own.zoneId,
        called: zone?.name || "This zone",
        detail,
        approvalScope,
      });
      if (approvalScope !== JsonText.of(scopeOf(yield* here))) {
        return yield* gone;
      }
      return { zoneId: own.zoneId, family: undefined };
    }
    const family = yield* familyOf(projects, projectId);
    return { zoneId: own.zoneId, family };
  });
});

/** A link names one project or thread. A quotation in an answer has no call that could ask. */
export const makeFamilyRead = Effect.fn("makeFamilyRead")(function* () {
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
        approvalScope: JsonText.of([scopeOf(own), scopeOf(other), target.id]),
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
