import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as TestClock from "effect/testing/TestClock";

import { openWaits } from "./openWaits.ts";
import type { OpenWait } from "./openWaits.ts";

const open = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  wait: Pick<OpenWait, "what" | "seen" | "from">,
): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    const ended = Deferred.makeUnsafe<never>();
    const one: OpenWait = { ...wait, end: (error) => Deferred.doneUnsafe(ended, Effect.die(error)) };
    openWaits.add(one);
    return Effect.raceFirst(effect, Deferred.await(ended)).pipe(
      // `@effect/vitest` interrupts a test whose time is over before anybody asks what it waited for.
      Effect.onExit((exit) => Effect.sync(() => Exit.hasInterrupts(exit) || openWaits.delete(one))),
    );
  });

/** Real time, also where the test has a clock of its own: what is waited for may be anywhere. */
const pause = Effect.sleep("20 millis").pipe(Effect.provideService(Clock.Clock, Clock.Clock.defaultValue()));

/**
 * Waits for something that has to come. It has no limit of its own: the test has one, and when that is over it says that
 * this never came.
 */
export const waitFor = (what: string, seen?: () => unknown) => {
  const from = new Error(what);
  return <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => open(effect, { what, seen, from });
};

/** Looks again and again until it is so, as `waitFor` does, and also says what it saw last. */
export const waitUntil: {
  <A, B extends A>(
    what: string,
    isSo: (found: A) => found is B,
  ): <E, R>(look: Effect.Effect<A, E, R>) => Effect.Effect<B, E, R>;
  <A>(what: string, isSo: (found: A) => boolean): <E, R>(look: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
} = <A>(what: string, isSo: (found: A) => boolean) => {
  const from = new Error(what);
  return <E, R>(look: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      let last: A | undefined;
      const looking = look.pipe(
        Effect.tap((found) =>
          Effect.sync(() => {
            last = found;
          }),
        ),
        Effect.tap((found) => (isSo(found) ? Effect.void : pause)),
        Effect.repeat({ until: isSo }),
      );
      return open(looking, { what, seen: () => last, from });
    });
};

/**
 * Lets so much time pass on the clock of the test before each look, for `waitUntil`. What sleeps may not have begun to
 * when a test moves the clock, so once is not enough.
 */
export const passing =
  (time: Duration.Input) =>
  <A, E, R>(look: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.andThen(TestClock.adjust(time), look);

/** Looks again and again until there is something, and answers with that. */
export const waitForSome =
  (what: string) =>
  <A, E, R>(look: Effect.Effect<A | undefined, E, R>): Effect.Effect<A, E, R> =>
    look.pipe(waitUntil(what, (found) => found !== undefined));

/** Long enough for what would come at once, and the one length of time that tests wait for. */
const A_WHILE_MS = 500;
/**
 * Looks for a while whether something stays so, and answers with what it was at last, at once when it is so no more. For
 * what must not happen, where nothing else tells that it did not: whoever can wait for something does that.
 */
export const stays =
  <A>(isSo: (found: A) => boolean) =>
  <E, R>(look: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      const real = Clock.Clock.defaultValue();
      const end = real.currentTimeMillisUnsafe() + A_WHILE_MS;
      return look.pipe(
        Effect.tap((found) => (isSo(found) ? pause : Effect.void)),
        Effect.repeat({ while: (found) => isSo(found) && real.currentTimeMillisUnsafe() < end }),
      );
    });
