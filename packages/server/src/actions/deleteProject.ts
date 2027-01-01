import { ask } from "@loft/database/Store";
import { Rejected } from "@loft/domain/error";
import type * as Project from "@loft/domain/Project";
import * as Effect from "effect/Effect";

import { AgentRunner } from "../agent/AgentRunner.ts";
import { EngineSessions } from "../engines/EngineSessions.ts";
import { Subscriptions } from "../events/Subscriptions.ts";
import { Attachments } from "../files/Attachments.ts";
import { History } from "../history/History.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Machines } from "../machines/Machines.ts";
import { Projects } from "../projects/Projects.ts";
import { Terminals } from "../terminals/Terminals.ts";

/** Ends all that goes on in these. What is stopped so stays stopped, also once they are restored. */
const quieten = Effect.fnUntraced(function* (ids: ReadonlyArray<Project.ProjectId>) {
  const threads = (yield* ask((yield* ThreadStore).list)).filter(({ projectId }) => ids.includes(projectId));
  yield* (yield* AgentRunner).forget(threads.map((thread) => thread.id));
  const terminals = yield* Terminals;
  yield* Effect.forEach(ids, terminals.closeAll, { discard: true });
  const machines = yield* Machines;
  const awake = (yield* machines.list).filter(
    ({ projectId, kept, wanted }) => projectId !== null && ids.includes(projectId) && !kept && wanted === "hot",
  );
  // One that cannot sleep now does later, by itself.
  yield* Effect.forEach(
    awake,
    ({ environmentId }) =>
      Effect.ignore(machines.update(environmentId, { wanted: "cold" }), {
        log: "Info",
        message: "An environment of a deleted project was not put to sleep",
      }),
    { discard: true },
  );
});

/**
 * Has nobody see a project any more, nor its threads, and ends all that goes on there. It can be restored for a while, see
 * `Projects.setAside`. What becomes of others that are inside has to be said: they go with it, or up one place.
 */
export const deleteProject = Effect.fn("deleteProject")(function* (id: Project.ProjectId, children?: Project.Children) {
  const projects = yield* Projects;
  const remove = Effect.gen(function* () {
    const inside = yield* projects.inside(id);
    if (inside.length > 0 && children === undefined) {
      return yield* new Rejected({
        reason: { _tag: "InUse" },
        detail: `${inside.length === 1 ? "Another project is" : `${inside.length} projects are`} inside. Say what is to become of that`,
      });
    }
    if (children === "keep") {
      yield* projects.lift(id);
    }
    const ids = children === "remove" ? [id, ...inside.map((one) => one.id)] : [id];
    yield* quieten(ids);
    return yield* projects.setAside(ids);
  });
  // Somebody may have made one inside meanwhile, whose agent works.
  yield* Effect.retry(remove, { times: 5, while: () => children !== undefined });
});

/** Forgets one that was deleted, with all that was deleted with it: threads, files and what others keep for them. */
export const removeForGood = Effect.fn("removeForGood")(function* (id: Project.ProjectId) {
  const projects = yield* Projects;
  const ids = yield* projects.deletedTogether(id);
  if (ids.length === 0) {
    return;
  }
  const subscriptions = yield* Subscriptions;
  const attachments = yield* Attachments;
  yield* Effect.forEach(ids, (one) => Effect.andThen(subscriptions.endAll(one), attachments.removeAll(one)), {
    discard: true,
  });
  // Nobody can be inside of one that nobody sees.
  yield* Effect.orDie(projects.remove(ids));
  yield* (yield* History).collect;
  yield* (yield* EngineSessions).forgetGone;
});
