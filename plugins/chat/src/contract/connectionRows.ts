import { makeHolding } from "@loft/database/holding";
import { uuid } from "@loft/database/Store";
import { query, throughOutages } from "@loft/database/statements";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Sharding from "effect/cluster/Sharding";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as SubscriptionRef from "effect/SubscriptionRef";

/** Another server may have changed one, or taken one over. */
const LOOK_AGAIN = Duration.seconds(10);

/** Why a connection is not heard, and whether that stays so until somebody does something. */
export interface Trouble {
  readonly problem: string;
  readonly needsPerson: boolean;
}

/** How the connections of a service do, as it is kept, and which server hears each. */
export interface ConnectionRows {
  readonly heard: (id: string) => Effect.Effect<void>;
  readonly notHeard: (id: string, why: Trouble) => Effect.Effect<void>;
  readonly remove: (id: string) => Effect.Effect<void>;
  /** Does it while this server has the connection, and waits for that otherwise. */
  readonly whileHolding: Effect.Success<ReturnType<typeof makeHolding>>["whileHolding"];
}

/** The same in a table with `id`, `is_heard`, `problem`, `needs_person`, `holder` and `held_until`. */
export const makeConnectionRows = Effect.fnUntraced(function* (table: string) {
  const sql = yield* SqlClient.SqlClient;
  const { whileHolding } = yield* makeHolding({ table: sql`${sql(table)}`, left: () => sql`is_heard = false` });
  /** Only if something is another way than before: each change is told to the app. */
  const change = (id: string, to: Statement.Fragment, unless: Statement.Fragment) =>
    Effect.asVoid(query(sql`UPDATE ${sql(table)} SET ${to} WHERE id = ${uuid(id)} AND NOT (${unless})`));

  return {
    change,
    heard: (id) =>
      change(
        id,
        sql`is_heard = true, problem = NULL, needs_person = false`,
        sql`is_heard AND problem IS NULL AND NOT needs_person`,
      ),
    notHeard: (id, { problem, needsPerson }) =>
      change(
        id,
        sql`is_heard = false, problem = ${problem}, needs_person = ${needsPerson}`,
        sql`NOT is_heard AND problem IS NOT DISTINCT FROM ${problem} AND needs_person = ${needsPerson}`,
      ),
    remove: (id) => Effect.asVoid(query(sql`DELETE FROM ${sql(table)} WHERE id = ${uuid(id)}`)),
    whileHolding,
  } satisfies ConnectionRows & { readonly change: unknown };
});

interface Followed<One> {
  readonly list: Effect.Effect<ReadonlyArray<One>>;
  /** What did not happen when they were not found, for the log. */
  readonly broken: string;
}

/** The connections of a service, for whoever wants to hear of each change of them. */
export const followConnections = Effect.fnUntraced(function* <One>({ list, broken }: Followed<One>) {
  const now = yield* SubscriptionRef.make(yield* list);
  const stirred = yield* Queue.sliding<void>(1);
  yield* keepLooking({
    round: Effect.gen(function* () {
      yield* SubscriptionRef.set(now, yield* list);
      return LOOK_AGAIN;
    }),
    news: Queue.take(stirred),
    broken,
    afterBroken: LOOK_AGAIN,
  }).pipe(Effect.forkScoped);
  return {
    /** All of them, now and whenever something of them has changed, also by another server. */
    changes: SubscriptionRef.changes(now),
    /** Does something with one, and has them looked for at once. */
    stirring: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.tap(effect, Queue.offer(stirred, undefined)),
  };
});

/** Only the shard owner competes for the database lease. The registration lives as long as this listener. */
export const makeListener = Effect.fnUntraced(function* (service: string, { whileHolding }: ConnectionRows) {
  // oxlint-disable-next-line effecttsgo/unstable-api-usage -- Effect Cluster
  const cluster = yield* Effect.serviceOption(Sharding.Sharding);
  if (Option.isNone(cluster)) {
    return whileHolding;
  }

  return <R>(id: string, work: Effect.Effect<never, never, R>) =>
    cluster.value
      .registerSingleton(`LoftChat:${service}:${id}`, throughOutages(whileHolding(id, work)))
      .pipe(Effect.uninterruptible, Effect.andThen(Effect.never), Effect.scoped);
});
