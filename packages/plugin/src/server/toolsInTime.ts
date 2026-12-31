import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/**
 * How long a program gets until it has Loft's tools. An agent without them says that it can do nothing, so nobody goes on
 * before that, and a host that has too much to do needs far longer than usual.
 */
const TIME_FOR_TOOLS = Duration.minutes(2);
/** What programs are told of how long they are to wait by themselves: longer, as they would then go on without them. */
export const LONGEST_FOR_PROGRAM = Duration.toMillis(Duration.times(TIME_FOR_TOOLS, 5));

export const withoutTools = (program: string, host: string): string =>
  `${program} did not get Loft's tools, without which the agent can do nothing. ${host} may have too much to do. Try again.`;

/** Whether the program has them in time, and says in the log how long that took. */
export const inTime = Effect.fnUntraced(function* <E>(program: string, has: Effect.Effect<void, E>) {
  const [took, found] = yield* Effect.timed(Effect.timeoutOption(has, TIME_FOR_TOOLS));
  const facts = { program, took: Duration.format(took) };
  if (Option.isNone(found)) {
    yield* Effect.logWarning("A program did not take in Loft's tools", facts);
    return false;
  }
  yield* Effect.logInfo("A program has taken in Loft's tools", facts);
  return true;
});

/** Which list of tools a program knows, that hears of another one and then asks for it. */
export const makeNews = (program: string, tell: Effect.Effect<void>) => {
  let newest = 0;
  /** Done once the program has the newest list. */
  let coming: Deferred.Deferred<void> | undefined;
  let isBehind = false;
  return {
    /** There are other tools. It does not wait for the program. */
    change: Effect.suspend(() => {
      newest += 1;
      coming ??= Deferred.makeUnsafe();
      return tell;
    }),
    /** As it is given a list: what to say once it has that. */
    given: (): (() => void) => {
      const which = newest;
      return () => {
        if (which === newest) {
          const before = coming;
          [coming, isBehind] = [undefined, false];
          if (before !== undefined) {
            Deferred.doneUnsafe(before, Effect.void);
          }
        }
      };
    },
    /** Answers once it has the newest, or whether it never took that in. Then nobody waits for that one again. */
    current: Effect.suspend(() => {
      const waited = coming;
      return waited === undefined
        ? Effect.succeed(!isBehind)
        : Effect.tap(inTime(program, Deferred.await(waited)), (has) =>
            Effect.sync(() => {
              if (!has && coming === waited) {
                [coming, isBehind] = [undefined, true];
              }
            }),
          );
    }),
  };
};
