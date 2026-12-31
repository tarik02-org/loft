import * as Effect from "effect/Effect";
import * as SqlError from "effect/sql/SqlError";

const by = (reason: SqlError.SqlError["reason"]) => Effect.fail(new SqlError.SqlError({ reason }));

/** What a store in memory fails with where the schema of the database would refuse a row that others refer to, or miss. */
export const refusedByOthers = by(new SqlError.ConstraintError({ cause: new Error("Something refers to it") }));
/** The same where there is one already of what may be there once. */
export const refusedAsSecond = by(
  new SqlError.UniqueViolation({ cause: new Error("There is one already"), constraint: "memory" }),
);
