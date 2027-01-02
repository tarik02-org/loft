import { ask } from "@loft/database/Store";
import type { Project, ProjectId } from "@loft/domain/Project";
import { inFamily } from "@loft/domain/projectTree";
import type { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { Access } from "../access/Access.ts";
import type { AccessCall, Intended } from "../access/Access.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "../threads/Ceilings.ts";

const changed = Tool.failed("The threads or their permissions have changed. Check them before trying again.");

export const makeSendingWork = Effect.fn("makeSendingWork")(function* () {
  const access = yield* Access;
  const ceilings = yield* Ceilings;
  const projects = yield* Projects;
  const store = yield* ThreadStore;

  const across = Effect.fnUntraced(function* (
    from: ProjectId,
    to: Project,
    { detail, usual }: Pick<Intended, "detail" | "usual">,
  ) {
    const here = yield* projects.get(from).pipe(Effect.catchTag("NotFound", () => Effect.fail(changed)));
    if (here.zoneId !== to.zoneId) {
      return yield* changed;
    }
    const actions: Array<Intended> = [];
    if (!inFamily(here, to)) {
      actions.push({
        kind: "thread.send",
        target: to.id,
        called: to.name,
        detail,
        ...(usual === undefined ? {} : { usual }),
        doubt: "This project is outside the family of the one asking.",
      });
    }
    const placement = [here.zoneId, here.id, here.parentId, to.id, to.parentId].join(":");
    return { actions, placement };
  });

  const allow = Effect.fnUntraced(function* (
    asker: AccessCall,
    from: ProjectId,
    actions: Effect.Effect<ReadonlyArray<Intended>, Tool.ToolFailure>,
    to?: ThreadId,
  ) {
    const inspect = Effect.gen(function* () {
      if ((yield* ask(store.meta(asker.threadId)))?.projectId !== from) {
        return yield* changed;
      }
      const intended = yield* actions;
      const words = yield* Effect.forEach(intended, (action) => access.evaluate(asker, { _tag: "Action", action }));
      const scope = intended.map(({ authority: _authority, ...action }) => action);
      return { intended, scope, words, behind: yield* ceilings.behind(asker) };
    });
    const before = yield* inspect;
    yield* access.checkAll(asker, before.intended);
    const verify = Effect.gen(function* () {
      const now = yield* inspect;
      if (
        !Equal.equals(before.scope, now.scope) ||
        // Remembering an approval changes authority. No old leave is needed if every check now allows this same work.
        (!Equal.equals(before.intended, now.intended) && !now.words.every(({ word }) => word === "allow")) ||
        !Equal.equals(before.behind, now.behind) ||
        now.words.some(
          ({ word, refusal }, index) =>
            refusal !== undefined || (word !== "allow" && word !== before.words[index]?.word),
        )
      ) {
        return yield* changed;
      }
    });

    return {
      verify,
      deliver: <A, E>(effect: Effect.Effect<A, E>) =>
        projects.withTree(
          Effect.gen(function* () {
            // Lock in the same order when two agents write to each other.
            for (const id of (to === undefined ? [asker.threadId] : [asker.threadId, to]).toSorted()) {
              yield* ask(store.takePositions(id, 0));
            }
            yield* verify;
            return yield* effect;
          }),
        ),
    };
  });

  return { across, allow, escalation: access.escalation };
});
