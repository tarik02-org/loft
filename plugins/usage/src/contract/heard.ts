import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

/** Nobody falls so far behind; if so, what is older counts less. */
const MOST = 100;

/**
 * For what is heard in callbacks of a library, and is to be told to `Limits` as long as that is there: `tell` can be
 * called at any time, and says nothing to anybody until somebody is `listening`.
 */
export const makeHeard = <Heard>() => {
  const nobody = (_heard: Heard): void => {};
  let hears = nobody;
  return {
    tell: (heard: Heard): void => {
      hears(heard);
    },
    /** Takes one after another until the scope closes. */
    listening: Effect.fnUntraced(function* (take: (heard: Heard) => Effect.Effect<void>) {
      const news = yield* Queue.sliding<Heard>(MOST);
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          hears = (heard) => {
            Queue.offerUnsafe(news, heard);
          };
        }),
        () =>
          Effect.sync(() => {
            hears = nobody;
          }),
      );
      yield* Stream.fromQueue(news).pipe(Stream.runForEach(take), Effect.forkScoped);
    }),
  };
};
