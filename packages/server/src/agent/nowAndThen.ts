import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";

/** For what changes more often than anybody can read: it is told at most ten times a second, and always the last of it. */
export const makeNowAndThen = Effect.fn("makeNowAndThen")(function* () {
  const news = yield* Queue.sliding<void>(1);

  return {
    changed: () => {
      Queue.offerUnsafe(news, undefined);
    },
    /** Begins to tell, until the scope closes. What has changed before is told then, too. */
    tellBy: <E, R>(tell: Effect.Effect<void, E, R>) =>
      Queue.take(news).pipe(
        Effect.andThen(tell),
        Effect.andThen(Effect.sleep("100 millis")),
        Effect.forever,
        Effect.forkScoped,
      ),
  };
});
