import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";

/**
 * Runs effects from within Electron's events, for as long as the scope is open. Electron waits for nobody, but what an
 * effect does without waiting is done by the time that the event is over.
 */
export const makeRunning = Effect.fn("makeRunning")(function* () {
  const run = yield* FiberSet.makeRuntime();

  return (effect: Effect.Effect<void>): void => {
    run(Effect.tapDefect(effect, (error) => Effect.logError("What an event led to broke", { error })));
  };
});

/** Something that is there until the scope closes, such as what listens to an event. */
export const during = (begin: () => void, end: () => void) =>
  Effect.acquireRelease(Effect.sync(begin), () => Effect.sync(end));
