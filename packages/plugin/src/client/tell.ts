import type { Reason } from "@loft/utils/Reason";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";

import { Stopped } from "../host/Stopped.ts";
import { Teller } from "../host/Teller.ts";

// What a person is told of what they have started, by the pipe of its effect. What a form or a button shows in its own
// place, such as why something was refused, needs none of it.

interface Said<Needs> {
  readonly says: string;
  /** What there is to do about it, such as `Undo`. It cannot fail, so it has an `orTell` of its own. */
  readonly action?: { readonly name: string; readonly run: Effect.Effect<unknown, never, Needs> };
}
type Saying<Needs> = string | Said<Needs> | undefined;

/**
 * Says for a moment that something is done, where the page does not show it by itself. A function says it by what came of
 * it, or nothing.
 *
 *     rename.pipe(tell(({ name }) => `Renamed to “${name}”`), orTell("Couldn't rename it"));
 */
export const tell =
  <A, Needs = never>(saying: Saying<Needs> | ((result: A) => Saying<Needs>)) =>
  <E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | Needs | Teller> =>
    Effect.tap(effect, (result) =>
      Effect.gen(function* () {
        const said = typeof saying === "function" ? saying(result) : saying;
        if (said === undefined) {
          return;
        }
        const teller = yield* Teller;
        const services = yield* Effect.context<Needs>();
        const { stopped } = yield* Stopped;
        const { says, action } = typeof said === "string" ? { says: said } : said;
        yield* teller.done(
          says,
          action && {
            name: action.name,
            onAct: () => {
              Effect.runForkWith(services)(Effect.raceFirst(action.run, stopped));
            },
          },
        );
      }),
    );

/**
 * Tells why something was not done, after these words: `Couldn't clone tides`. What is stopped tells nothing. What was
 * told of the last try is over as it begins again.
 */
export const orTell =
  (what: string) =>
  <A, E extends Reason, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | void, never, R | Teller> =>
    Effect.gen(function* () {
      const teller = yield* Teller;
      yield* teller.again(what);
      // BOUNDARY: The UI supervises the whole action to report untagged Reasons and defects without reporting cancellation.
      return yield* Effect.catchCause(effect, (cause) => {
        if (Cause.hasInterruptsOnly(cause)) {
          return Effect.interrupt;
        }
        const failure = teller.failed(what, Cause.squash(cause));
        return Cause.hasDies(cause)
          ? Effect.andThen(Effect.logError("Something that a person started broke", cause), failure)
          : failure;
      });
    });
