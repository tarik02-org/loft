import { makeRunning } from "@loft/utils/byItself";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";

import { here } from "#/connection/place.ts";
import { forgetKept, makeRoom } from "#/connection/kept.ts";

// What was last read from the server is kept on this device (`kept.ts`). What a person wrote and the server does not
// have is elsewhere: `views/keptViews.ts`.

/** While something changes all the time, it is written this often. */
const PAUSE = "3 seconds";

/** What has changed since it was written, by a name of its own, and what writes it. */
const changed = new Map<string, () => Effect.Effect<void>>();

const write = Effect.suspend(() => {
  const all = [...changed.values()];
  changed.clear();
  return Effect.forEach(all, (one) => one(), { concurrency: "unbounded", discard: true });
});

/** Open while something waits. */
const some = Latch.makeUnsafe();

/** Keeps something soon, as it is by then. `keeping` writes it. */
export const keepLast = (name: string, keep: () => Effect.Effect<void>): void => {
  changed.set(name, keep);
  some.openUnsafe();
};

/**
 * Writes what has changed for as long as this runs, now and then, and all of it when the page may be gone in a moment. No
 * more stays than there is room for.
 */
export const keeping: Effect.Effect<void> = Effect.gen(function* () {
  const run = yield* makeRunning();
  const { onLeaving } = yield* here;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      onLeaving(() => {
        run(write);
      }),
    ),
    (stop) => Effect.sync(stop),
  );
  run(makeRoom());
  for (;;) {
    yield* some.await;
    yield* Effect.sleep(PAUSE);
    some.closeUnsafe();
    // Beside this: a storage that does not answer must not stop what comes after.
    run(write);
  }
}).pipe(Effect.scoped);

/** For when somebody signs out, or is signed out. */
export const forgetLast: Effect.Effect<void> = Effect.suspend(() => {
  changed.clear();
  return forgetKept;
});
