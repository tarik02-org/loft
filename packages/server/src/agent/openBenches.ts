import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

/** The benches that are open: those of sessions, and those of calls that go on without one. */
export const makeOpenBenches = () => {
  const open = new Map<Thread.ThreadId, Set<Effect.Effect<void>>>();
  return {
    /** Counts it in until the scope closes. `close` ends it before that. */
    add: (id: Thread.ThreadId, close: Effect.Effect<void>) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          open.set(id, new Set([...(open.get(id) ?? []), close]));
        }),
        () =>
          Effect.sync(() => {
            const others = [...(open.get(id) ?? [])].filter((one) => one !== close);
            if (others.length === 0) {
              open.delete(id);
            } else {
              open.set(id, new Set(others));
            }
          }),
      ),
    threads: (): ReadonlyArray<Thread.ThreadId> => [...open.keys()],
    /** Closes those of a thread. Its calls are cut off, and go on where the thread goes. */
    close: (id: Thread.ThreadId) => Effect.suspend(() => Effect.all([...(open.get(id) ?? [])], { discard: true })),
  };
};
export type OpenBenches = ReturnType<typeof makeOpenBenches>;
