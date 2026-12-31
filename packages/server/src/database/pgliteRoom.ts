import { query } from "@loft/database/statements";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";

// What was changed or deleted stays in the files until a `VACUUM` gives its room to new rows. A server of PostgreSQL has
// a process for that. PGlite has none, so its files would only grow.

/** Often enough: in five days of much work some hundred megabytes were dead. */
const AGAIN = "1 day";
/** Not as the server starts, when people wait for it. */
const AT_FIRST = "1 hour";
const LOOK_AGAIN = "1 minute";

/**
 * Gives the room of dead rows to new ones. Everybody else waits for PGlite meanwhile, which took a second for 300 MB, so
 * it is not done while an agent works. Answers whether it was.
 */
export const makeRoom = Effect.fn("makeRoom")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const working = yield* query(sql`SELECT 1 FROM threads WHERE state = 'running' LIMIT 1`);
  if (working.length > 0) {
    return false;
  }
  yield* query(sql`VACUUM`);
  return true;
});

/** Does so once a day, for as long as the scope is open. */
export const keepRoom = Effect.fn("keepRoom")(function* () {
  yield* makeRoom().pipe(
    Effect.catchDefect((defect) =>
      Effect.as(Effect.logError("The database did not get back the room of what is gone", { defect }), true),
    ),
    Effect.repeat({ until: (isDone) => isDone, schedule: Schedule.spaced(LOOK_AGAIN) }),
    Effect.repeat(Schedule.spaced(AGAIN)),
    Effect.delay(AT_FIRST),
    Effect.forkScoped,
  );
});
