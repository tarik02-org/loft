import { waitUntil } from "@loft/domain/testing/waiting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

let isLost = false;
let refusals = 0;
const unreachable = Effect.suspend(() => {
  refusals += 1;
  return Effect.fail(
    new SqlError.SqlError({ reason: new SqlError.ConnectionError({ cause: new Error("connection lost") }) }),
  );
});
/** The database as the server reaches it, over a connection that can be lost. */
export const losable = <R>(context: Context.Context<R | SqlClient.SqlClient>) => {
  const sql = Context.get(context, SqlClient.SqlClient);
  const client = new Proxy(sql, {
    apply: (target, self, parts) => (isLost ? unreachable : Reflect.apply(target, self, parts)),
    get: (target, name, self) =>
      name === "withTransaction"
        ? <A, E, B>(effect: Effect.Effect<A, E, B>) =>
            Effect.suspend(() => (isLost ? unreachable : target.withTransaction(effect)))
        : Reflect.get(target, name, self),
  });
  return Context.add(context, SqlClient.SqlClient, client);
};

/** From now on the database cannot be reached, until this is called with `false`. */
export const loseDatabase = (lost: boolean): void => {
  isLost = lost;
};

/** Waits until somebody asks the database and does not reach it. */
export const databaseMissed = Effect.suspend(() => {
  const before = refusals;
  return Effect.sync(() => refusals > before).pipe(waitUntil("somebody to miss the database", (isMissed) => isMissed));
});
