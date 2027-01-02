import type * as Thread from "@loft/domain/Thread";
import { LeaseLost } from "@loft/engine/Engine";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { atomically, query } from "@loft/database/statements";
import { makeAtomically, orDieAway, rows } from "@loft/database/Store";
import { databaseNow } from "@loft/database/time";

/** The number may be larger than one of JavaScript. */
const asLeases = rows(Schema.Struct({ epoch: Schema.String }));

const asTimes = rows(Schema.Struct({ left: Schema.Finite }));

const LIFETIME_SECONDS = 30;

/** How long another server has a thread yet, in milliseconds, unless it renews that; nothing if nobody else has it. */
export const heldElsewhere = Effect.fn("heldElsewhere")(function* (threadId: Thread.ThreadId, holder: string) {
  const sql = yield* SqlClient.SqlClient;
  const [lease] = yield* query(
    sql`
      SELECT (extract(epoch FROM expires_at - ${databaseNow}) * 1000)::float8 AS left FROM thread_leases
      WHERE thread_id = ${threadId} AND holder <> ${holder} AND expires_at > ${databaseNow}
    `.pipe(asTimes),
  );
  return lease?.left;
});

/**
 * Makes this process the only one that runs a thread, until the scope closes, or fails at once if another one does.
 * `check` belongs in the transaction of every write: it refuses a holder that was replaced.
 */
export const acquireLease = Effect.fn("acquireLease")(function* (threadId: Thread.ThreadId, holder: string) {
  const sql = yield* SqlClient.SqlClient;
  const expiry = sql`${databaseNow} + make_interval(secs => ${LIFETIME_SECONDS})`;

  const ask = Effect.gen(function* () {
    const [lease] = yield* query(
      sql`
      INSERT INTO thread_leases (thread_id, holder, epoch, expires_at)
      SELECT id, ${holder}, 1, ${expiry} FROM threads WHERE id = ${threadId}
      ON CONFLICT (thread_id) DO UPDATE SET
        holder = excluded.holder, epoch = thread_leases.epoch + 1, expires_at = excluded.expires_at
      WHERE thread_leases.expires_at <= ${databaseNow} OR thread_leases.holder = excluded.holder
      RETURNING epoch::text
    `.pipe(asLeases),
    );
    return lease === undefined ? yield* new LeaseLost({ threadId }) : lease.epoch;
  });
  // Away from the database it cannot be given back, and expires.
  const take = Effect.acquireRelease(ask, (held) =>
    Effect.ignore(
      sql`
        UPDATE thread_leases SET expires_at = ${databaseNow} - interval '1 second'
        WHERE thread_id = ${threadId} AND holder = ${holder} AND epoch = ${held}::bigint
      `,
      { log: "Debug", message: "The lease of a thread was not given back" },
    ),
  );
  const epoch = yield* take;

  const gone = yield* Deferred.make<never, LeaseLost>();
  const ours = sql`thread_id = ${threadId} AND holder = ${holder} AND epoch = ${epoch}::bigint`;
  const lost = new LeaseLost({ threadId });
  const notify = Deferred.fail(gone, lost);

  // Most checks need just one statement. If another transaction has the lock, wait for it
  // before asking for a fresh statement timestamp, as for renewal below.
  const held = query(sql`
    SELECT 1 FROM thread_leases WHERE ${ours} AND expires_at > ${databaseNow} FOR SHARE SKIP LOCKED
  `);

  const check = Effect.gen(function* () {
    if (yield* Deferred.isDone(gone)) {
      return yield* lost;
    }
    if ((yield* held).length > 0) {
      return;
    }

    yield* query(sql`SELECT 1 FROM thread_leases WHERE ${ours} FOR SHARE`);
    if ((yield* Deferred.isDone(gone)) || (yield* held).length === 0) {
      yield* notify;
      return yield* lost;
    }
  });

  // databaseNow is the start of the statement. A lock wait must not extend an expired lease.
  const renew = Effect.gen(function* () {
    yield* query(sql`SELECT 1 FROM thread_leases WHERE ${ours} FOR UPDATE`);
    const renewed = yield* query(sql`
      UPDATE thread_leases SET expires_at = ${expiry} WHERE ${ours} AND expires_at > ${databaseNow} RETURNING 1
    `);
    if (renewed.length === 0) {
      return yield* lost;
    }
  }).pipe(atomically, Effect.provideService(SqlClient.SqlClient, sql));

  yield* check;
  yield* Effect.andThen(Effect.sleep(Duration.seconds(LIFETIME_SECONDS / 3)), renew).pipe(
    Effect.forever,
    Effect.catchTag("LeaseLost", () => notify),
    Effect.catchDefect((cause) =>
      Effect.andThen(Effect.logWarning("The lease of a thread was not renewed", { cause }), notify),
    ),
    Effect.forkScoped,
  );

  const writeTogether = yield* makeAtomically();
  const guarded = Effect.fn("ThreadLease.guarded")(<A, E>(write: Effect.Effect<A, E>) =>
    orDieAway(writeTogether(Effect.andThen(check, write))),
  );

  return { check, gone, guarded };
});
