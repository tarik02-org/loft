import { ask } from "@loft/database/Store";
import type * as Project from "@loft/domain/Project";
import * as Effect from "effect/Effect";

import { History } from "../history/History.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";

/** Does what a person wants with a project or a thread of it, and notes in each conversation which environments came and went there. */
export const notingEnvironments = Effect.fn("notingEnvironments")(function* <A, E, R>(
  id: Project.ProjectId,
  change: Effect.Effect<A, E, R>,
) {
  const projects = yield* Projects;
  const history = yield* History;
  const threads = (yield* ask((yield* ThreadStore).list)).filter(
    ({ projectId, parent }) => projectId === id && parent === null,
  );
  const namesNow = Effect.forEach(threads, (thread) =>
    Effect.map(projects.equipped(id, thread.id), ({ environments }) => environments.map(({ name }) => name)),
  );
  const before = yield* namesNow;
  const done = yield* change;
  const after = yield* namesNow;
  for (const [index, { id: threadId }] of threads.entries()) {
    const [had = [], has = []] = [before[index], after[index]];
    const notes = [
      ...has.filter((name) => !had.includes(name)).map((name) => ({ name, attached: true })),
      ...had.filter((name) => !has.includes(name)).map((name) => ({ name, attached: false })),
    ];
    // Before the first message there is no conversation that anything could have changed in.
    if (notes.length > 0 && (yield* history.lastTurn(threadId)) !== undefined) {
      yield* Effect.forEach(notes, (note) => history.note(threadId, { _tag: "Environment", ...note }), {
        discard: true,
      });
    }
  }
  return done;
});

/** Attaches environments and detaches others, as a person says. */
export const equipByHand = Effect.fn("equipByHand")(function* (id: Project.ProjectId, change: Project.EquipProject) {
  return yield* notingEnvironments(id, (yield* Projects).equip(id, change));
});
