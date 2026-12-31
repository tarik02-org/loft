import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

/** What is on its way for longer holds nobody up. */
const LANDS_WITHIN = "3 seconds";

/** For what goes to a service: whoever interrupts it waits until it is done, and with all that is to follow from it. */
export const landing = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const going = yield* Effect.forkChild(effect);
  return yield* Fiber.join(going).pipe(
    Effect.onInterrupt(() => Effect.timeoutOption(Effect.interruptible(Fiber.await(going)), LANDS_WITHIN)),
  );
});
