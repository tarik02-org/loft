import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";

/** For what goes on by itself. Nobody waits for it, so that it broke is only in the log. */
export const byItself = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.tapDefect(effect, (defect) => Effect.logError("Something that goes on by itself broke", { defect }));

/** Starts such effects from plain calls, such as events of the page, for as long as the scope is open. */
export const makeRunning = Effect.fn("makeRunning")(function* () {
  const run = yield* FiberSet.makeRuntime();

  return (effect: Effect.Effect<unknown>): void => {
    run(byItself(effect));
  };
});
