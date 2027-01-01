import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";

/**
 * Makes what a request asks for, or answers with what the same request has made before: the app sends one again when the
 * connection was gone before the answer came. `newId` is the identity of what is made.
 */
export const once = <A, E, R, E2, R2>(
  newId: string | undefined,
  find: (newId: string) => Effect.Effect<A | undefined, E2, R2>,
  make: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | E2, R | R2> =>
  newId === undefined
    ? make
    : Effect.gen(function* () {
        const before = yield* find(newId);
        if (before !== undefined) {
          return before;
        }
        // A concurrent insert can surface as a store defect or a typed failure; replay only if the same ID now exists.
        return yield* Effect.catchCauseIf(
          make,
          (cause) => !Cause.hasInterrupts(cause),
          (cause) =>
            Effect.filterOrElse(
              find(newId),
              (made) => made !== undefined,
              () => Effect.failCause(cause),
            ),
        );
      });
