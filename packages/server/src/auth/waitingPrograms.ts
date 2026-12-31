import type { WaitingProgram } from "@loft/domain/Auth";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** Anybody may ask. More than so many that nobody has answered are sent away, or strangers could fill the memory. */
const MOST_WAITING = 20;
/** It asks every two seconds what has come of it. Whoever says nothing for so long has gone. */
const SILENCE = Duration.seconds(15);
/** Long enough to find another device, and to sign in there. */
export const WAITS = Duration.minutes(10);

interface Waiting extends WaitingProgram {
  /** The hash of what only the program knows. */
  readonly secret: string;
  readonly client: string;
  readonly resource: string;
  readonly until: number;
  heardAt: number;
  isRefused: boolean;
}
export type AskingToWait = Pick<Waiting, "code" | "name" | "secret" | "client" | "resource">;

/**
 * Programs that ask to sign in where no browser is, each for as long as it is there. A person knows the one in front of
 * them by its code. They are in the memory of this server alone, as computers are that wait to be allowed.
 */
export const makeWaitingPrograms = Effect.fn("makeWaitingPrograms")(function* (tell: Effect.Effect<void>) {
  const scope = yield* Effect.scope;
  const waiting = new Map<string, Waiting>();
  const isThere = (one: Waiting, now: number) =>
    one.until > now && one.heardAt > now - Duration.toMillis(SILENCE) && waiting.get(one.code) === one;
  const forget = (one: Waiting) =>
    Effect.suspend(() => {
      waiting.delete(one.code);
      return tell;
    });
  /** Those who look at the list are to see that one has gone. */
  const watch = (one: Waiting): Effect.Effect<void> =>
    Effect.gen(function* () {
      do {
        yield* Effect.sleep(SILENCE);
      } while (isThere(one, yield* Clock.currentTimeMillis));
      if (waiting.get(one.code) === one) {
        yield* forget(one);
      }
    });

  return {
    /** Whether there is room for it. */
    add: Effect.fnUntraced(function* (asking: AskingToWait) {
      if (waiting.size >= MOST_WAITING) {
        yield* Effect.logWarning("Too many programs wait to be let in, and another one was sent away");
        return false;
      }
      const now = yield* Clock.currentTimeMillis;
      const one = { ...asking, until: now + Duration.toMillis(WAITS), heardAt: now, isRefused: false };
      waiting.set(one.code, one);
      yield* Effect.forkIn(watch(one), scope);
      yield* tell;
      return true;
    }),
    /** What to say to the program that knows this secret. It is there still, as it asks. */
    heard: Effect.fnUntraced(function* (secret: string) {
      const now = yield* Clock.currentTimeMillis;
      const one = [...waiting.values()].find((other) => other.secret === secret);
      if (one === undefined || !isThere(one, now)) {
        return "gone" as const;
      }
      one.heardAt = now;
      if (one.isRefused) {
        yield* forget(one);
        return "refused" as const;
      }
      return "waits" as const;
    }),
    list: Effect.map(Clock.currentTimeMillis, (now): ReadonlyArray<WaitingProgram> =>
      [...waiting.values()]
        .filter((one) => !one.isRefused && isThere(one, now))
        .map(({ code, name }) => ({ code, name })),
    ),
    /** One that has this code and that nobody has answered. */
    find: (code: string) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const one = waiting.get(code);
        return one === undefined || one.isRefused || !isThere(one, now) ? undefined : one;
      }),
    forget,
    refuse: (one: Waiting) =>
      Effect.suspend(() => {
        one.isRefused = true;
        return tell;
      }),
  };
}) satisfies (tell: Effect.Effect<void>) => Effect.Effect<unknown, never, Scope.Scope>;
