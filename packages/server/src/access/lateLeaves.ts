import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

/**
 * Leaves that came when whoever needed them may have been gone. Each is good for one more try, and for a while. They are
 * in the memory of the process: after a restart the person is asked again.
 */
export const makeLateLeaves = Effect.fn("makeLateLeaves")(function* (lasts: Duration.Duration) {
  /** Until when, by what they are for. */
  const all = yield* Ref.make<ReadonlyMap<string, number>>(new Map());
  return {
    keep: Effect.fnUntraced(function* (what: string) {
      const now = yield* Clock.currentTimeMillis;
      yield* Ref.update(
        all,
        (before) =>
          new Map([...before].filter(([, until]) => until > now).concat([[what, now + Duration.toMillis(lasts)]])),
      );
    }),
    /** Uses one up. Answers whether there was one. */
    take: Effect.fnUntraced(function* (what: string) {
      const now = yield* Clock.currentTimeMillis;
      const until = yield* Ref.modify(all, (before) => [
        before.get(what),
        new Map([...before].filter(([one]) => one !== what)),
      ]);
      return until !== undefined && until > now;
    }),
  };
});
