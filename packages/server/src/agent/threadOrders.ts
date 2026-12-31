import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { rows } from "@loft/database/Store";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Changes } from "../changes/Changes.ts";
import { AgentSessions } from "./AgentSessions.ts";
import { isOrder } from "./leftStops.ts";

/** What a person, or what they did, asks of who runs a thread's agent. */
export const ThreadOrder = Schema.Union([
  /** Ends the agent with its calls. */
  Schema.TaggedStruct("Stop", {}),
  Schema.TaggedStruct("Rest", {}),
  Schema.TaggedStruct("GiveUp", {}),
  Schema.TaggedStruct("EndStrays", {}),
  /** Sums the conversation up, or lets go of a thread at rest, so that whoever asks can. */
  Schema.TaggedStruct("Compact", { keep: Schema.optionalKey(Schema.String) }),
  Schema.TaggedStruct("EndCall", { callId: CallId, isAwaited: Schema.Boolean }),
]);
export type ThreadOrder = typeof ThreadOrder.Type;

const asIds = rows(Schema.Struct({ id: Schema.String }));
const asThreads = rows(Schema.Struct({ id: ThreadId }));
const asOrders = rows(Schema.Struct({ id: Schema.String, what: ThreadOrder }));
const encodeOrder = Schema.encodeEffect(Schema.fromJsonString(ThreadOrder));

/**
 * For so long a server may take to do it. One that is gone without a word has its threads for half a minute, and nobody
 * else can do anything to them before that is over.
 */
const PATIENCE = Duration.seconds(35);
/** Without a word from the other server the table is looked at again. */
const LOOK_AGAIN = Duration.seconds(1);

/** Brings what is asked of a thread to the server that has it. */
export const makeThreadOrders = Effect.fn("makeThreadOrders")(function* (
  /**
   * Has what a server without a word left go on here, and waits until it does, as only then there is something to stop.
   * A thread that is here already takes no time.
   */
  takeOver: (id: Thread.ThreadId) => Effect.Effect<void>,
) {
  const sql = yield* SqlClient.SqlClient;
  const { signal, signals } = yield* Changes;
  const sessions = yield* AgentSessions;
  const isOpenOrder = yield* isOrder;

  /** Waits until the server that has the thread has done it. Answers whether it did. */
  const isDoneThere = Effect.fnUntraced(function* (id: Thread.ThreadId, order: ThreadOrder) {
    // Heard from before it is asked for, so that no answer is missed.
    const { next } = yield* signals;
    const what = yield* Effect.orDie(encodeOrder(order));
    const { id: orderId } = yield* query(
      sql`
        INSERT INTO thread_orders (thread_id, what, created_at)
        VALUES (${id}, ${what}::text::jsonb, ${yield* now}) RETURNING id::text
      `.pipe(asIds, inserted),
    );
    yield* signal({ kind: "ordered", id });
    const answered = Effect.repeat(next, {
      until: (said) => (said.kind === "obeyed" || said.kind === "free") && said.id === id,
    });
    const isOpen = Effect.map(
      query(sql`SELECT 1 FROM thread_orders WHERE id = ${orderId}::bigint`),
      (found) => found.length > 0,
    );
    const isOver = Effect.gen(function* () {
      yield* Effect.timeoutOption(answered, LOOK_AGAIN);
      return !(yield* isOpen) || !(yield* sessions.isElsewhere(id));
    });
    yield* Effect.repeat(isOver, { until: (over) => over }).pipe(Effect.timeoutOption(PATIENCE));
    // Whoever has it by now is not to do it too.
    const left = yield* query(sql`DELETE FROM thread_orders WHERE id = ${orderId}::bigint RETURNING id`);
    return left.length === 0;
  }, Effect.scoped);

  /** Orders that are being done here. */
  const atWork = new Set<string>();

  return {
    /** Threads of which something is asked. Their server may have missed the word that says so. */
    asked: Effect.map(
      query(sql`SELECT DISTINCT thread_id::text AS id FROM thread_orders WHERE ${isOpenOrder}`.pipe(asThreads)),
      (found) => found.map(({ id }) => id),
    ),
    /** Has it done where the thread is: here, or by another server. */
    ask: <E, R>(id: Thread.ThreadId, order: ThreadOrder, here: Effect.Effect<void, E, R>) =>
      Effect.gen(function* () {
        if ((yield* sessions.isElsewhere(id)) && (yield* isDoneThere(id, order))) {
          return;
        }
        // Nobody may have it at all: a lease can have run out just now, without anybody having looked since.
        yield* takeOver(id);
        yield* here;
      }),
    /** Does what others want of a thread that is not theirs. */
    obey: Effect.fnUntraced(function* (id: Thread.ThreadId, act: (order: ThreadOrder) => Effect.Effect<void>) {
      if (yield* sessions.isElsewhere(id)) {
        return;
      }
      // Whoever asked has given up by then, or was gone before it could take its order back.
      yield* query(sql`
        DELETE FROM thread_orders
        WHERE thread_id = ${id} AND ${isOpenOrder} AND created_at < ${yield* now} - make_interval(secs => ${Duration.toSeconds(PATIENCE)})
      `);
      const open = yield* query(
        sql`
          SELECT id::text, what FROM thread_orders WHERE thread_id = ${id} AND ${isOpenOrder} ORDER BY thread_orders.id
        `.pipe(asOrders),
      );
      for (const { id: orderId, what } of open) {
        if (atWork.has(orderId)) {
          continue;
        }
        atWork.add(orderId);
        yield* Effect.andThen(act(what), query(sql`DELETE FROM thread_orders WHERE id = ${orderId}::bigint`)).pipe(
          Effect.ensuring(Effect.sync(() => atWork.delete(orderId))),
        );
      }
      yield* signal({ kind: "obeyed", id });
    }),
  };
});
