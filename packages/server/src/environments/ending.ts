import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

/** What the daemon says of an end: its exit code, or why nobody knows. */
type End = { readonly code: number } | { readonly cause: unknown };

/**
 * How something ended that runs in an environment. The marks in what it prints say so once all of it has come, and count
 * where there are any; the daemon may say so before that.
 */
export const endingOf = <A, E>(
  exited: Promise<number>,
  marks: readonly [Deferred.Deferred<number>, ...Array<Deferred.Deferred<number>>],
  read: { readonly whole: (exitCode: number) => A; readonly otherwise: (end: End) => Effect.Effect<A, E> },
): Effect.Effect<A, E> => {
  // Observed at once: letting go rejects it, and nobody may be waiting then.
  const observed = exited.then(
    (code): End => ({ code }),
    (cause: unknown): End => ({ cause }),
  );
  const whole = Effect.map(Effect.forEach(marks, Deferred.await), ([exitCode]) => read.whole(exitCode));
  return Effect.raceFirst(
    whole,
    Effect.flatMap(
      Effect.promise(() => observed),
      (end) => (marks.every(Deferred.isDoneUnsafe) ? whole : read.otherwise(end)),
    ),
  );
};
