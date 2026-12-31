import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Does this in a transaction, while nobody else on the database does something under the same name, also no other server:
 * whoever comes second waits until the first is over. PostgreSQL itself refuses one of two that make the same thing at
 * the same moment, such as a function, also with `IF NOT EXISTS` or `OR REPLACE`.
 */
export const oneAtATime =
  (name: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.flatMap(SqlClient.SqlClient, (sql) =>
      sql.withTransaction(Effect.andThen(sql`SELECT pg_advisory_xact_lock(hashtextextended(${name}, 0))`, effect)),
    );
