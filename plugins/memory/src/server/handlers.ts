import { once } from "@loft/database/once";
import { Projects } from "@loft/plugin/server/Projects";
import * as Effect from "effect/Effect";

import { MemoryBatchId } from "../Memory.ts";
import { MemoryRpcs } from "../MemoryRpcs.ts";
import { Dreaming } from "./Dreaming.ts";
import { Memories } from "./Memories.ts";

/** What the app is answered. */
export const handlers = MemoryRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* Memories;
    const places = yield* Projects;
    const dreaming = yield* Dreaming;
    const made = (id: string) =>
      Effect.catchTag(store.batch(MemoryBatchId.make(id)), "MemoryGone", () => Effect.undefined);
    return MemoryRpcs.of({
      list: ({ words }) => store.find(words),
      get: ({ memoryId }) => store.get(memoryId),
      apply: ({ newId, ...batch }) => once(newId, made, store.apply(batch, undefined, newId)),
      pin: ({ memoryId, isPinned }) => store.pin(memoryId, isPinned),
      history: () => store.history,
      batch: ({ batchId }) => store.batch(batchId),
      undo: ({ batchId, newId }) => once(newId, made, store.undo(batchId, newId)),
      ofThread: ({ threadId }) => store.ofThread(threadId),
      repositories: () => places.repositories,
      dreams: () => dreaming.state,
      dreamable: () => dreaming.changed,
      dreamEverywhere: ({ work }) => dreaming.everywhere(work),
      dreamAt: ({ newId, place, work }) => once(newId, dreaming.begunBy, dreaming.at(place, work, newId)),
      planDreams: ({ plan }) => dreaming.plan(plan),
    });
  }),
);
