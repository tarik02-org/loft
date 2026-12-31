import * as Effect from "effect/Effect";
import * as RcMap from "effect/RcMap";
import * as Semaphore from "effect/Semaphore";

/** Has what is done for the same key go one at a time, and holds up nothing for others. */
export const makeTurns = Effect.fnUntraced(function* <K>() {
  const turns = yield* RcMap.make({ lookup: (_key: K) => Semaphore.make(1) });
  return (key: K) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.scoped(Effect.flatMap(RcMap.get(turns, key), (turn) => turn.withPermit(effect)));
});
