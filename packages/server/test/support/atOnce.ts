import { waitUntil } from "@loft/domain/testing/waiting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";

/** Ends in place of a wait for what does not come any more. */
const early = <A, E>(fiber: Fiber.Fiber<A, E>) =>
  Effect.andThen(Fiber.join(fiber), Effect.die(new Error("One was over before the other had to wait for it")));

/**
 * Begins `second` when `first` has written a row that both change, and before anybody can see that: it comes to wait for
 * it, whatever it has read by then. Answers with what both of them did.
 */
export const atOnce = Effect.fnUntraced(function* <A, B, E1, E2, R1, R2>(
  first: Effect.Effect<A, E1, R1>,
  second: Effect.Effect<B, E2, R2>,
  /** A word in the statement that waits, such as the name of its table. */
  about = "threads",
) {
  const sql = yield* SqlClient.SqlClient;
  const [isWritten, mayEnd] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
  const holding = yield* first.pipe(
    Effect.tap(() => Deferred.succeed(isWritten, undefined)),
    Effect.tap(() => Deferred.await(mayEnd)),
    sql.withTransaction,
    Effect.forkChild,
  );
  yield* Effect.raceFirst(Deferred.await(isWritten), early(holding));
  const waiting = yield* Effect.forkChild(second);
  yield* sql`
    SELECT 1 FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE ${`%${about}%`}
  `.pipe(
    waitUntil("the second change to wait for the first", (found) => found.length > 0),
    Effect.raceFirst(early(waiting)),
  );
  yield* Deferred.succeed(mayEnd, undefined);
  return yield* Effect.all([Fiber.join(holding), Fiber.join(waiting)]);
});
