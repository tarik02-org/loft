import { ask } from "@loft/database/Store";
import { levelNamed, strictestLevel } from "@loft/domain/Level";
import { levelIn } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import type { HeldThreads } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";

/**
 * Writes down for servers that know no agents how far threads go that agents hold. `Ceilings` does not go by it: it asks
 * the agents.
 */
export const makeHoldingLevels = Effect.fn("makeHoldingLevels")(function* () {
  const store = yield* ThreadStore;
  const projects = yield* Projects;
  const catalog = yield* Catalog;

  const holdOne = Effect.fnUntraced(function* (id: ThreadId) {
    const thread = yield* ask(store.meta(id));
    if (thread === undefined) {
      return;
    }
    const settings = yield* Effect.orDie(projects.settingsOf(thread));
    const made = yield* catalog.levels;
    const held = [levelIn(settings), ...settings.agentLevels.map(({ value }) => value)];
    const level = held.length === 1 ? null : strictestLevel(held.map((one) => levelNamed(made, one))).id;
    yield* ask(store.holdLevel(id, level));
  });

  return Effect.fn("Threads.holdLevels")(function* (held: HeldThreads) {
    yield* Effect.forEach(yield* ask(store.heldBy(held)), holdOne, { discard: true });
  });
});
