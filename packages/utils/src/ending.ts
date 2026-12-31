import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

// What is done as an effect ends. Neither of the two is done where it is interrupted: nobody knows then what came of it.

type Doing = (() => void) | Effect.Effect<unknown>;
const done = (doing: Doing) => (Effect.isEffect(doing) ? doing : Effect.sync(doing));

/** Undoes something once an effect has failed or broken, such as putting back into its field what was sent. */
export const onFailed =
  (undo: Doing) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.onError(effect, (cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : done(undo)));

/** Does something once it is known what came of an effect, whichever that is. */
export const onEnded =
  (doing: Doing) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.onExit(effect, (exit) =>
      Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause) ? Effect.void : done(doing),
    );
