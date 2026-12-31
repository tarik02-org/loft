import * as Effect from "effect/Effect";

/**
 * The same change to several, at once. One that is refused leaves the others to come to their end, and is told of then:
 * `Effect.forEach` alone would break them off, and nobody would know how far they were.
 */
export const changeEach = <Id, A, E, R>(ids: ReadonlyArray<Id>, change: (id: Id) => Effect.Effect<A, E, R>) =>
  Effect.forEach(ids, (id) => Effect.result(change(id)), { concurrency: "unbounded" }).pipe(
    Effect.flatMap((results) => Effect.forEach(results, (result) => Effect.fromResult(result))),
  );
