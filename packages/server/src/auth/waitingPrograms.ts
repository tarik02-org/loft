import { databaseNow } from "@loft/database/time";
import { oneAtATime } from "@loft/database/oneAtATime";
import { passingOver, query, throughOutages } from "@loft/database/statements";
import { rows } from "@loft/database/Store";
import { WaitingProgram } from "@loft/domain/Auth";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";

/** Anybody may ask. More than so many that nobody has answered are sent away, or strangers could fill the table. */
const MOST_WAITING = 20;
/** It asks every two seconds what has come of it. Whoever says nothing for so long has gone. */
const SILENCE = Duration.seconds(15);
/** That it was heard is written only so often. */
const NOTED = Duration.seconds(5);
/** Long enough to find another device, and to sign in there. */
export const WAITS = Duration.minutes(10);

const Waiting = Schema.Struct({
  ...WaitingProgram.fields,
  /** The hash of what only the program knows. */
  secret: Schema.String,
  client: Schema.String,
  resource: Schema.String,
});
export type Waiting = typeof Waiting.Type;

const asWaiting = rows(Waiting);
const asShown = rows(WaitingProgram);
const asCounted = rows(Schema.Struct({ count: Schema.Int }));
const asHeard = rows(Schema.Struct({ isRefused: Schema.Boolean, isNoted: Schema.Boolean }));

/**
 * The table `waiting_programs`: those that ask to sign in where no browser is, each for as long as it is there. A person
 * knows the one in front of them by its code.
 */
export const makeWaitingPrograms = Effect.fn("makeWaitingPrograms")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const scope = yield* Effect.scope;
  const seconds = (duration: Duration.Duration) => sql`make_interval(secs => ${Duration.toSeconds(duration)}::float8)`;
  const isThere = sql`(until > ${databaseNow} AND heard_at > ${databaseNow} - ${seconds(SILENCE)})`;

  /** Those who look at the list are to see that one has gone. */
  const forgetOnceGone = Effect.fnUntraced(
    function* (code: string) {
      yield* Effect.sleep(SILENCE);
      yield* query(sql`DELETE FROM waiting_programs WHERE code = ${code} AND NOT ${isThere}`);
      return yield* query(sql`SELECT 1 FROM waiting_programs WHERE code = ${code}`);
    },
    Effect.repeat({ while: (left) => left.length > 0 }),
    throughOutages,
    passingOver("A program that waited was not looked after"),
  );

  const insert = Effect.fnUntraced(
    function* ({ code, name, secret, client, resource }: Waiting) {
      yield* sql`DELETE FROM waiting_programs WHERE NOT ${isThere}`;
      const [waiting] = yield* asCounted(sql`SELECT count(*)::int AS count FROM waiting_programs`);
      if (waiting === undefined || waiting.count >= MOST_WAITING) {
        return false;
      }

      yield* sql`
        INSERT INTO waiting_programs (code, name, secret, client, resource, until, heard_at)
        VALUES (${code}, ${name}, ${secret}, ${client}, ${resource}, ${databaseNow} + ${seconds(WAITS)}, ${databaseNow})
      `;
      return true;
    },
    oneAtATime("loft: waiting programs"),
    Effect.provideService(SqlClient.SqlClient, sql),
    query,
  );

  /** Whether there is room for it. */
  const add = Effect.fn("WaitingPrograms.add")(function* (one: Waiting) {
    const hasRoom = yield* insert(one);
    yield* hasRoom
      ? Effect.forkIn(forgetOnceGone(one.code), scope)
      : Effect.logWarning("Too many programs wait to be let in, and another one was sent away");
    return hasRoom;
  });

  /** What to say to the program that knows this secret. It is there still, as it asks. */
  const heard = Effect.fn("WaitingPrograms.heard")(function* (secret: string) {
    const [one] = yield* sql`
      SELECT is_refused AS "isRefused", heard_at > ${databaseNow} - ${seconds(NOTED)} AS "isNoted"
      FROM waiting_programs WHERE secret = ${secret} AND ${isThere}
    `.pipe(asHeard, query);
    if (one === undefined) {
      return "gone" as const;
    }
    if (one.isRefused) {
      yield* query(sql`DELETE FROM waiting_programs WHERE secret = ${secret}`);
      return "refused" as const;
    }

    if (!one.isNoted) {
      yield* query(sql`UPDATE waiting_programs SET heard_at = ${databaseNow} WHERE secret = ${secret}`);
    }
    return "waits" as const;
  });

  const list = Effect.fn("WaitingPrograms.list")(function* () {
    return yield* sql`
      SELECT code, name FROM waiting_programs WHERE ${isThere} AND NOT is_refused ORDER BY until
    `.pipe(asShown, query);
  });

  /** One that has this code and that nobody has answered. It waits no more then, unless the transaction fails. */
  const take = Effect.fn("WaitingPrograms.take")(function* (code: string) {
    const [one] = yield* sql`
      DELETE FROM waiting_programs WHERE code = ${code} AND ${isThere} AND NOT is_refused
      RETURNING code, name, secret, client, resource
    `.pipe(asWaiting, query);
    return one;
  });

  const refuse = Effect.fn("WaitingPrograms.refuse")(function* (code: string) {
    yield* query(sql`UPDATE waiting_programs SET is_refused = true WHERE code = ${code}`);
  });

  return { add, heard, list, take, refuse };
}) satisfies () => Effect.Effect<unknown, never, Scope.Scope | SqlClient.SqlClient>;
