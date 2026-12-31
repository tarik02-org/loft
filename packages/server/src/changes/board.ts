import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";

/**
 * News for readers that are not equally fast. What comes while one is busy it gathers into one piece, so nobody has a
 * queue that grows, and nobody waits for the slowest.
 */
export const makeBoard = <News>() => {
  const readers = new Set<(news: News) => void>();
  const tellUnsafe = (news: News) => {
    for (const hear of readers) {
      hear(news);
    }
  };

  return {
    tell: (news: News) =>
      Effect.sync(() => {
        tellUnsafe(news);
      }),
    /** For where no effect can run, as in a logger. */
    tellUnsafe,
    /**
     * Hears of all from now on until the scope closes. `take` waits until there is a piece, and takes it.
     * `gather` adds to the piece that nobody took yet; as long as it says `undefined`, there is none.
     */
    read: <Piece>(gather: (piece: Piece | undefined, news: News) => Piece | undefined) =>
      Effect.gen(function* () {
        const latch = Latch.makeUnsafe();
        let gathered: Piece | undefined;
        const hear = (news: News) => {
          gathered = gather(gathered, news);
          if (gathered !== undefined) {
            latch.openUnsafe();
          }
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => readers.add(hear)),
          () => Effect.sync(() => readers.delete(hear)),
        );
        const take: Effect.Effect<Piece> = Effect.suspend(() => {
          const piece = gathered;
          if (piece === undefined) {
            return Effect.andThen(latch.await, take);
          }
          gathered = undefined;
          latch.closeUnsafe();
          return Effect.succeed(piece);
        });
        return { take };
      }),
  };
};
