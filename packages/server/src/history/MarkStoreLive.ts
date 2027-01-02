import { CallId } from "@loft/domain/CallId";
import { mustBeThere } from "@loft/database/statements";
import { rows, uuid } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import type { TokenId } from "@loft/domain/Auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { makeLines } from "./lines.ts";
import {
  goingOnFrom,
  joined,
  jsonOfMark,
  Mark,
  MarkColumn,
  restored,
  saidTo,
  withComing,
  withLimitOf,
  withoutPlaces,
} from "./Mark.ts";
import { MarkStore } from "./MarkStore.ts";
import type { MarkedPlace } from "./MarkStore.ts";
import { LastOfThread } from "./TurnStore.ts";

const asMarks = rows(Schema.Struct({ ceiling: Mark, isNewWord: Schema.Boolean }));
const asTurns = rows(LastOfThread);
const asSaid = rows(Schema.Struct({ isPerson: Schema.Boolean }));
const asGoing = rows(
  Schema.Struct({
    turn: Schema.NullOr(LastOfThread),
    begun: Schema.Array(
      Schema.Struct({
        ceiling: MarkColumn,
        isPerson: Schema.Boolean,
        isNewWord: Schema.Boolean,
        staysInPlace: Schema.Boolean,
      }),
    ),
  }),
);

export const makeMarkStore = Effect.fn("makeMarkStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { lineOf, visible } = makeLines(sql);
  const shownTurns = visible(sql`turns`, sql`o.first_position`);
  /** As `isNewWord` in `throttled.ts`. */
  const isNewWord = sql`(
    message->>'_tag' = 'User' AND message->>'note' IS NULL
      AND (message->>'from' IS DISTINCT FROM 'automation' OR message->'writer' IS NOT NULL)
  )`;
  /** What the agent has or gets in this turn, and no turn shows yet. What waits to begin one of its own has no hand in it. */
  const comingTo = (threadId: ThreadId) => sql`
    thread_inbox m WHERE m.thread_id = ${uuid(threadId)} AND m.message IS NOT NULL AND m.position IS NULL
      AND NOT (m.message->>'_tag' = 'Report' AND m.script IS NOT NULL)
      -- One that was handed over before another that a turn shows was lost on the way. If it comes again, it says so then.
      AND ((m.delivered_at IS NULL AND NOT m.throttled AND NOT m.held) OR (m.delivered_at IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM thread_inbox later
        WHERE later.thread_id = m.thread_id AND later.position IS NOT NULL AND later.delivered_at > m.delivered_at
      )))
  `;

  /**
   * The turn of a call. One that is not written down yet is of the last turn, which has all that the next one begins
   * with.
   */
  const turnAt = ({ threadId, callId = CallId.make("") }: MarkedPlace) => sql`
    WITH RECURSIVE ${lineOf({ threadId })}, called AS (
      SELECT max(o.position) AS position FROM ${visible(sql`items`, sql`o.position`)}
      CROSS JOIN LATERAL jsonb_array_elements(o.head->'toolCalls') AS made
      WHERE ${callId}::text <> '' AND o.kind = 'Assistant' AND (
        made->>'callId' = ${callId} OR starts_with(${callId}::text, (made->>'callId') || '/')
      )
    )
    SELECT o.branch_id::text AS "branchId", o.ordinal, o.state, o.ceiling, o.leaves, l.upper IS NULL AS "isOwn",
      o.first_position::float8 AS first
    FROM ${shownTurns} WHERE o.first_position <= coalesce((SELECT position FROM called), o.first_position)
    ORDER BY o.first_position DESC LIMIT 1
  `;
  const turnOf = (place: MarkedPlace) => Effect.map(turnAt(place).pipe(asTurns), ([turn]) => turn);

  const going = Effect.fn("MarkStore.going")(function* (threadId: ThreadId) {
    const { turn, begun } = yield* sql`
      SELECT (SELECT to_json(t) FROM (${turnAt({ threadId })}) t) AS turn, (
        SELECT coalesce(json_agg(b), '[]') FROM (
          SELECT ceiling, message->>'_tag' = 'User' AND message->>'from' IS NULL AS "isPerson",
            ${isNewWord} AS "isNewWord", ceiling IS NULL AND (
              message->>'_tag' = 'Restart' OR message->>'note' IS NOT NULL
                OR coalesce(message->'happenings' = '[]', false)
            ) AS "staysInPlace"
          FROM thread_inbox
          WHERE thread_id = ${uuid(threadId)} AND message IS NOT NULL AND delivered_at IS NULL AND NOT throttled
          ORDER BY seq
        ) b
      ) AS begun
    `.pipe(
      asGoing,
      Effect.flatMap(([row]) => mustBeThere()(row)),
    );
    if (turn?.state === "running") {
      // One that goes on in a branch that this one left is over here.
      return { isRunning: turn.isOwn, mark: turn.ceiling };
    }
    const isFreed = begun.some(({ isPerson }) => isPerson);
    // As it is written down once the turn begins: `recording.ts`.
    const before = turn?.leaves ?? null;
    const leaves = begun.some((one) => one.isNewWord) ? restored(before) : before;
    const left = begun.every((one) => one.staysInPlace) ? leaves : withoutPlaces(leaves);
    return { isRunning: false, mark: joined([isFreed ? null : left, ...begun.map((one) => saidTo(before, one))]) };
  });

  const write = Effect.fnUntraced(function* (
    { branchId, ordinal }: Pick<LastOfThread, "branchId" | "ordinal">,
    ceiling: Mark | null,
    leaves: Mark | null,
  ) {
    yield* sql`
      UPDATE turns SET ceiling = ${yield* jsonOfMark(ceiling)}::text::jsonb,
        leaves = ${yield* jsonOfMark(leaves)}::text::jsonb
      WHERE branch_id = ${branchId} AND ordinal = ${ordinal}
    `;
  });

  const of = Effect.fn("MarkStore.of")(function* (place: MarkedPlace) {
    const { threadId } = place;
    // Most threads have none at all, and are asked at each call.
    const isMarked = yield* sql`
      WITH RECURSIVE ${lineOf({ threadId })} SELECT 1 FROM ${shownTurns} WHERE o.ceiling IS NOT NULL LIMIT 1
    `;
    const turn = isMarked.length === 0 ? undefined : yield* turnOf(place);
    const coming = yield* sql`
      SELECT m.ceiling, ${isNewWord} AS "isNewWord" FROM ${comingTo(threadId)} AND m.ceiling IS NOT NULL ORDER BY m.seq
    `.pipe(asMarks);
    const mark = turn?.ceiling ?? null;
    return joined([mark, ...coming.map((one) => saidTo(mark, one))]);
  });

  const next = Effect.fn("MarkStore.next")((id: ThreadId) => Effect.map(going(id), ({ mark }) => mark));

  const isPersons = Effect.fn("MarkStore.isPersons")(function* (threadId: ThreadId) {
    const [last] = yield* sql`
      WITH RECURSIVE ${lineOf({ threadId })}, said AS (
        SELECT true AS "isComing", m.seq AS at, m.message AS head FROM ${comingTo(threadId)}
        UNION ALL
        SELECT false, o.position, o.head FROM ${visible(sql`items`, sql`o.position`)} WHERE o.kind = 'User'
      )
      SELECT s.head->>'from' IS NULL AS "isPerson" FROM said s
      WHERE s.head->>'_tag' = 'User' AND s.head->>'note' IS NULL AND coalesce(s.head->>'from', 'agent') = 'agent'
      ORDER BY s."isComing" DESC, s.at DESC LIMIT 1
    `.pipe(asSaid);
    return last?.isPerson === true;
  });

  const join = Effect.fn("MarkStore.join")(function* (place: MarkedPlace, mark: Mark | null) {
    const turn = mark === null ? undefined : yield* turnOf(place);
    if (turn !== undefined) {
      const coming = goingOnFrom(turn.ceiling, mark);
      yield* write(turn, withComing(turn.ceiling, coming), withComing(turn.leaves, coming));
    }
  });

  const lift = Effect.fn("MarkStore.lift")(function* (threadId: ThreadId, party: TokenId, isLifted: boolean) {
    const turn = yield* turnOf({ threadId });
    if (
      turn?.state !== "running" ||
      turn.ceiling?.some(({ id, place, isReport }) => id === party && place === undefined && isReport !== true) !== true
    ) {
      return false;
    }
    yield* write(turn, withLimitOf(turn.ceiling, party, isLifted), withLimitOf(turn.leaves, party, isLifted));
    return true;
  });

  const turnOfInStore = Effect.fn("MarkStore.turnOf")(function* (place: MarkedPlace) {
    const turn = yield* turnOf(place);
    return turn === undefined ? undefined : `${turn.branchId}/${turn.ordinal}`;
  });

  return MarkStore.of({ of, next, going, isPersons, join, lift, turnOf: turnOfInStore });
});

export const MarkStoreLive = Layer.effect(MarkStore, makeMarkStore());
