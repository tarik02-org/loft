import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import type * as Scope from "effect/Scope";

/** After so long at rest a program is ended, whose session may stay open for much longer. */
const LONGEST_REST = Duration.minutes(5);

/** How many programs run at once. Each takes some hundred megabytes with a long conversation. */
export interface Programs {
  /** Waits for a place, and gives it back with the scope. The program that rests the longest makes room. */
  readonly enter: Effect.Effect<void, never, Scope.Scope>;
  /** Says that a program has nothing to do, and how it is ended. It can be started again any time. */
  readonly rests: (end: Effect.Effect<void>) => Effect.Effect<void>;
  readonly works: (end: Effect.Effect<void>) => void;
}

export const makePrograms = Effect.fn("makePrograms")(function* (most: number) {
  const places = yield* Semaphore.make(most);
  /** In the order they came to rest, with when that was. */
  const resting = new Map<Effect.Effect<void>, number>();
  let taken = 0;
  let waiting = 0;

  const makeRoom = Effect.fn("makeRoom")(() =>
    Effect.suspend(() => {
      const [oldest] = resting.keys();
      if (oldest === undefined) {
        return Effect.void;
      }
      resting.delete(oldest);
      return oldest;
    }),
  );

  yield* Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const [end, since] of resting) {
      if (now - since >= Duration.toMillis(LONGEST_REST) && resting.delete(end)) {
        yield* end;
      }
    }
  }).pipe(Effect.repeat(Schedule.spaced(Duration.minutes(1))), Effect.forkScoped);

  const programs: Programs = {
    enter: Effect.gen(function* () {
      if (taken + waiting >= most) {
        yield* makeRoom();
      }
      waiting += 1;
      yield* Effect.ensuring(
        Semaphore.takeScoped(places, 1),
        Effect.sync(() => {
          waiting -= 1;
        }),
      );
      taken += 1;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          taken -= 1;
        }),
      );
    }),
    rests: Effect.fnUntraced(function* (end) {
      resting.set(end, yield* Clock.currentTimeMillis);
      yield* waiting > 0 ? makeRoom() : Effect.void;
    }),
    works: (end) => {
      resting.delete(end);
    },
  };
  return programs;
});
