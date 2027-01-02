import { ask } from "@loft/database/Store";
import { NotFound } from "@loft/domain/error";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { ThreadStore } from "../history/ThreadStore.ts";

/** What each change of a thread begins with. */
export const makeOneThread = Effect.fn("makeOneThread")(function* () {
  const store = yield* ThreadStore;
  return {
    get: Effect.fn("Threads.get")(function* (id: Thread.ThreadId) {
      return (yield* ask(store.get(id))) ?? (yield* new NotFound({ entity: "Thread", id }));
    }),
    meta: Effect.fn("Threads.meta")(function* (id: Thread.ThreadId) {
      return (yield* ask(store.meta(id))) ?? (yield* new NotFound({ entity: "Thread", id }));
    }),
    /** Nobody else writes in the thread from then on until the transaction ends. */
    turn: (id: Thread.ThreadId) => ask(store.takePositions(id, 0)),
  };
});
