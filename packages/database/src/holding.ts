import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { query } from "./statements.ts";
import { uuid } from "./Store.ts";
import { databaseNow, now } from "./time.ts";

const RENEWED_EVERY = "10 seconds";
const HELD_FOR = "30 seconds";

interface HeldRows {
  /** The table, whose rows have `id uuid`, `holder uuid` and `held_until timestamptz`, by the time of the database. */
  readonly table: Statement.Fragment;
  /** What else is so of a row that nobody holds any more, from this time on. */
  readonly left: (time: Statement.Fragment) => Statement.Fragment;
  /** So long after a server was gone without a word, another one takes over. */
  readonly heldFor?: string;
}

interface Holds<E> {
  /** Has this server have the row, or go on to: `false` if another one has it. */
  readonly take: (id: string) => Effect.Effect<boolean, E>;
  /** So that another server need not wait. */
  readonly leave: (id: string) => Effect.Effect<unknown, E>;
}

/** The same wherever the rows are. */
export const holdingBy = <E>({ take, leave }: Holds<E>) => {
  /** Ends once another server has it. While the database does not answer, nobody can have taken it. */
  const lost = (id: string) =>
    Effect.sleep(RENEWED_EVERY).pipe(
      Effect.andThen(Effect.exit(take(id))),
      Effect.repeat({ until: (exit) => Exit.isSuccess(exit) && !exit.value }),
      Effect.asVoid,
    );
  return {
    /** Does it while this server has the row, and waits for that otherwise. */
    whileHolding: <R>(id: string, work: Effect.Effect<never, never, R>): Effect.Effect<never, never, R> =>
      Effect.gen(function* () {
        for (;;) {
          const isMine = yield* Effect.exit(take(id));
          if (Exit.isSuccess(isMine) && isMine.value) {
            yield* Effect.raceFirst(work, lost(id)).pipe(Effect.ensuring(Effect.exit(leave(id))));
          }
          yield* Effect.sleep(RENEWED_EVERY);
        }
      }),
  };
};

/**
 * Has one server at a time do something for a row, such as to hear a service. For a moment there may be two, where one
 * was too slow to say that it is there, so what they do has to bear that.
 */
export const makeHolding = Effect.fn("makeHolding")(function* ({ table, left, heldFor = HELD_FOR }: HeldRows) {
  const sql = yield* SqlClient.SqlClient;
  const me = yield* (yield* SecureRandom.SecureRandom).uuidV4();
  return holdingBy({
    take: (id) =>
      Effect.map(
        query(sql`
          UPDATE ${table} SET holder = ${me}::uuid, held_until = ${databaseNow} + ${heldFor}::interval
          WHERE id = ${uuid(id)} AND (holder = ${me}::uuid OR holder IS NULL OR held_until < ${databaseNow})
          RETURNING id
        `),
        (rows) => rows.length > 0,
      ),
    leave: (id) =>
      Effect.flatMap(now, (time) =>
        query(sql`
          UPDATE ${table} SET holder = NULL, held_until = NULL, ${left(time)}
          WHERE id = ${uuid(id)} AND holder = ${me}::uuid
        `),
      ),
  });
});
