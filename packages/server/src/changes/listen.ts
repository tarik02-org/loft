import * as PgClient from "@effect/sql-pg/PgClient";
import * as PgliteClient from "@effect/sql-pglite/PgliteClient";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What the database is told on a channel, until the scope closes. It fails when the connection is lost. `SqlClient`
 * knows nothing of channels, but the client that is behind it is there by its own name too.
 */
export const listenTo = Effect.fn("listenTo")(function* (channel: string) {
  const postgres = yield* Effect.serviceOption(PgClient.PgClient);
  if (Option.isSome(postgres)) {
    const told = yield* postgres.value.listen(channel);
    return { next: Effect.map(Queue.take(told), ({ payload }) => payload) };
  }
  const pglite = yield* Effect.serviceOption(PgliteClient.PgliteClient);
  if (Option.isNone(pglite)) {
    return yield* Effect.die(new Error("This database cannot tell of changes"));
  }
  const scope = yield* Effect.scope;
  // It has a single connection: within another's transaction, listening would end when that is undone.
  const told = yield* (yield* SqlClient.SqlClient).reserve.pipe(
    Effect.andThen(Effect.provideService(pglite.value.listen(channel), Scope.Scope, scope)),
    Effect.scoped,
  );
  return { next: Queue.take(told) };
});
