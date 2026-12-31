import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { createStore, useStore } from "zustand";

/** Threads that something is done with now, such as a new title that is looked for. */
const store = createStore<ReadonlySet<ThreadId>>(() => new Set());

/** Has the rows of a thread show it until that is over. Nothing is begun while something goes on there. */
export const whileChanging = <Needs>(
  id: ThreadId,
  doing: Effect.Effect<unknown, never, Needs>,
): Effect.Effect<unknown, never, Needs> =>
  Effect.suspend(() =>
    store.getState().has(id)
      ? Effect.void
      : Effect.acquireUseRelease(
          Effect.sync(() => {
            store.setState((all) => new Set([...all, id]), true);
          }),
          () => doing,
          () =>
            Effect.sync(() => {
              store.setState((all) => new Set([...all].filter((one) => one !== id)), true);
            }),
        ),
  );

export const useIsChanging = (id: ThreadId | undefined): boolean =>
  useStore(store, (all) => id !== undefined && all.has(id));
