import { millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { ShownReply } from "../../ChatRpcs.ts";
import { ConnectionId } from "../../contract/Chat.ts";
import { asIds } from "./columns.ts";
import { Mark } from "./marks.ts";
import { TieId } from "./ties.ts";

export const ReplyId = Schema.String.pipe(Schema.brand("ReplyId"));
export type ReplyId = typeof ReplyId.Type;
/** The message that a reply is an answer to. */
export const Answers = Schema.Struct({
  mark: Mark,
  /** The agent has said so. Else it shows as one only if somebody else has written there since. */
  isSure: Schema.Boolean,
  /** Words of it. */
  quote: Schema.NullOr(Schema.String),
});
export type Answers = typeof Answers.Type;
export const Reaction = Schema.Struct({ emoji: Schema.String, isBack: Schema.Boolean });
export type Reaction = typeof Reaction.Type;
/** One that has not got to where it goes. */
const PendingReply = Schema.Struct({
  id: ReplyId,
  tieId: TieId,
  /** Where it goes: that of the tie, or the channel above it. */
  place: Schema.String,
  isGone: Schema.Boolean,
  text: Schema.String,
  posted: Schema.Array(Schema.String),
  answers: Schema.NullOr(Answers),
  /** What it passes on. */
  forwards: Schema.NullOr(Schema.Array(Mark)),
  /** What it puts on the message that it answers, or takes back there, where it says nothing. */
  reaction: Schema.NullOr(Reaction),
});
export type PendingReply = typeof PendingReply.Type;
/** What became of one, or what is to come of it. */
export type ReplyState =
  | { readonly state: "writing" | "sent"; readonly text?: undefined; readonly reason?: undefined }
  /** With what is to be said. */
  | { readonly state: "waiting"; readonly text: string; readonly reason?: undefined }
  /** With why it was not sent. */
  | { readonly state: "refused" | "failed"; readonly text?: undefined; readonly reason: string };
export type NewReply = ReplyState & {
  readonly threadId: ThreadId;
  readonly tieId: TieId | null;
  readonly place: string | null;
  /** None while the agent still writes the message that it is in. */
  readonly position: number | null;
  readonly nth: number;
  readonly answers?: Answers | undefined;
  readonly forwards?: ReadonlyArray<Mark> | undefined;
  readonly reaction?: Reaction | undefined;
  /** Its first words, as far as they are known. */
  readonly begins?: string | undefined;
};
/** With the message that it is an answer to, by what the service calls that. */
const Meant = Schema.Struct({
  by: Schema.NullOr(Schema.String),
  connectionId: ConnectionId,
  place: Schema.String,
  messageId: Schema.String,
});
export type Meant = typeof Meant.Type;
const Shown = Schema.Struct({
  ...Struct.omit(ShownReply.fields, ["on", "forwarded"]),
  on: Schema.NullOr(Meant),
  forwarded: Schema.Array(Meant),
});

/** What another thread has sent to the chat with the owner. */
const Sent = Schema.Struct({ threadId: ThreadId, at: Schema.Finite, begins: Schema.String });
export type Sent = typeof Sent.Type;

const asSent = rows(Sent);
const asPending = rows(PendingReply);
const asReplies = rows(Shown);
const asPosted = rows(Schema.Struct({ id: ReplyId, place: Schema.String }));
const asGivenUp = rows(Schema.Struct({ id: ReplyId, threadId: ThreadId, tieId: TieId }));
const asSilences = rows(Schema.Struct({ sentAs: Schema.String }));
const encodeReaction = Schema.encodeSync(Schema.fromJsonString(Reaction));
const encodeForwards = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const encodeIds = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

/** After so many days nobody waits for an answer that the chat did not take. */
export const TOLD_DAYS = 2;

/** What agents have said to places and what became of it, and which messages they answered with silence. */
export const makeReplies = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const mark = sql`json_build_object(
    'id', m.id::text, 'tieId', m.tie_id, 'messageId', m.message_id, 'authorId', m.author_id
  )`;
  const meant = sql`json_build_object(
    'by', m.author, 'connectionId', t.connection_id, 'place', t.place, 'messageId', m.message_id
  )`;
  /** Of the messages that a reply passes on, in their order. */
  const ofForwarded = (one: Statement.Fragment) => sql`(
    SELECT coalesce(json_agg(${one} ORDER BY f.nth), '[]')
    FROM jsonb_array_elements_text(r.forwards) WITH ORDINALITY AS f(id, nth)
      JOIN plugin_chat.marks m ON m.id = f.id::bigint JOIN plugin_chat.ties t ON t.id = m.tie_id
  )`;
  /** Whether the person sees it there, also while more of it is to come. */
  const isThere = sql`(r.state = 'sent' OR (r.state = 'writing' AND r.posted <> '[]')) AND r.reaction IS NULL`;
  return {
    add: (one: NewReply) =>
      Effect.flatMap(now, (time) =>
        Effect.map(
          sql`
            INSERT INTO plugin_chat.replies
              (thread_id, tie_id, place, position, nth, state, reason, text, mark_id, is_answer, quote, forwards, reaction,
                begins, made_at)
            VALUES (${one.threadId}, ${one.tieId}, ${one.place}, ${one.position}, ${one.nth}, ${one.state},
              ${one.reason ?? null}, ${one.text ?? null}, ${one.answers?.mark.id ?? null}::text::bigint,
              ${one.answers?.isSure ?? false}, ${one.answers?.quote ?? null},
              ${one.forwards === undefined ? null : encodeForwards(one.forwards.map(({ id }) => id))}::text::jsonb,
              ${one.reaction === undefined ? null : encodeReaction(one.reaction)}::text::jsonb, ${one.begins ?? ""}, ${time})
            RETURNING id::text
          `.pipe(asIds, inserted),
          ({ id }) => ReplyId.make(id),
        ),
      ),
    posted: Effect.fn("Replies.posted")(function* (id: ReplyId, messageIds: ReadonlyArray<string>) {
      const json = yield* Effect.orDie(encodeIds(messageIds));
      yield* sql`UPDATE plugin_chat.replies SET posted = ${json}::text::jsonb WHERE id = ${id}`;
    }),
    /** It goes there as an answer to its message: in this place, which may be below that. */
    isAnswerIn: Effect.fn("Replies.isAnswerIn")(function* (id: ReplyId, place: string) {
      yield* sql`UPDATE plugin_chat.replies SET is_answer = true, place = ${place} WHERE id = ${id}`;
    }),
    /** What became of one that was written while the agent wrote it, once that is whole. */
    became: Effect.fn("Replies.became")(function* (
      id: ReplyId,
      { state, position, text, reason, begins = "" }: ReplyState & Pick<NewReply, "position" | "begins">,
    ) {
      yield* sql`
        UPDATE plugin_chat.replies SET state = ${state}, position = ${position}, text = ${text ?? null},
          reason = ${reason ?? null}, begins = ${begins}
        WHERE id = ${id}
      `;
    }),
    /** One that waited has got there, or never will. */
    ends: Effect.fn("Replies.ends")(function* (id: ReplyId, reason: string | null) {
      yield* sql`
        UPDATE plugin_chat.replies SET state = ${reason === null ? "sent" : "failed"}, reason = ${reason}, text = NULL
        WHERE id = ${id}
      `;
    }),
    /** What is there of these is to be taken back. */
    gone: Effect.fn("Replies.gone")(function* (id: ReplyId) {
      yield* sql`UPDATE plugin_chat.replies SET state = 'gone' WHERE id = ${id}`;
    }),
    /** The same for all that a server left in the middle: they are written anew. */
    startOver: Effect.fn("Replies.startOver")(function* (id: ThreadId) {
      yield* sql`UPDATE plugin_chat.replies SET state = 'gone' WHERE thread_id = ${id} AND state = 'writing'`;
    }),
    remove: Effect.fn("Replies.remove")(function* (id: ReplyId) {
      yield* sql`DELETE FROM plugin_chat.replies WHERE id = ${id}`;
    }),
    /** In the order in which they were said. */
    pending: (id: ThreadId) =>
      asPending(sql`
        SELECT r.id::text, r.tie_id::text AS "tieId", r.place, r.state = 'gone' AS "isGone",
          coalesce(r.text, '') AS text, r.posted,
          CASE WHEN m.id IS NOT NULL THEN json_build_object(
            'mark', ${mark}, 'isSure', r.is_answer, 'quote', r.quote
          ) END AS answers,
          CASE WHEN r.forwards IS NOT NULL THEN ${ofForwarded(mark)} END AS forwards, r.reaction
        FROM plugin_chat.replies r LEFT JOIN plugin_chat.marks m ON m.id = r.mark_id
        WHERE r.thread_id = ${uuid(id)} AND r.state IN ('waiting', 'gone')
        ORDER BY r.state <> 'gone', r.made_at, r.nth
      `),
    /** Nobody waits any more for what a service did not take for so long. Answers with what that is. */
    giveUp: (reason: string) =>
      Effect.flatMap(now, (time) =>
        sql`
          UPDATE plugin_chat.replies SET state = 'failed', reason = ${reason}, text = NULL
          WHERE state = 'waiting' AND made_at < ${time} - make_interval(days => ${TOLD_DAYS}::int)
          RETURNING id::text, thread_id::text AS "threadId", tie_id::text AS "tieId"
        `.pipe(asGivenUp),
      ),
    /** What the app shows of a thread. */
    shown: (id: ThreadId) =>
      asReplies(sql`
        SELECT DISTINCT ON (r.position, r.nth) r.position, r.nth, r.state, r.reason,
          CASE WHEN r.is_answer AND m.id IS NOT NULL THEN ${meant} END AS "on",
          CASE WHEN r.forwards IS NULL THEN '[]' ELSE ${ofForwarded(meant)} END AS forwarded
        FROM plugin_chat.replies r
          LEFT JOIN plugin_chat.marks m ON m.id = r.mark_id LEFT JOIN plugin_chat.ties t ON t.id = m.tie_id
        WHERE r.thread_id = ${uuid(id)} AND r.position IS NOT NULL AND r.state <> 'gone'
        ORDER BY r.position, r.nth, r.made_at DESC
      `),
    /** The one of which a message is there, by its place or the channel that this is in. */
    withPosted: (id: ConnectionId, place: string, messageId: string) =>
      Effect.map(
        sql`
          SELECT r.id::text, r.place FROM plugin_chat.replies r JOIN plugin_chat.ties t ON t.id = r.tie_id
          WHERE t.connection_id = ${id} AND r.posted ? ${messageId} AND r.place IS NOT NULL
            AND ${place} IN (t.place, coalesce(t.channel, t.place), r.place)
          LIMIT 1
        `.pipe(asPosted),
        ([found]) => found,
      ),
    /**
     * What other threads have sent to a chat that is this one's, and its agent was not told of, the first one first. From
     * now on it was.
     */
    tellOthers: (id: ConnectionId, channel: string, threadId: ThreadId) =>
      Effect.map(
        sql`
          UPDATE plugin_chat.replies r SET is_told = true FROM plugin_chat.ties t
          WHERE t.id = r.tie_id AND t.connection_id = ${id} AND coalesce(t.channel, t.place) = ${channel}
            AND ${isThere} AND NOT r.is_told AND r.thread_id <> ${uuid(threadId)}
          RETURNING r.thread_id::text AS "threadId", ${millisOf(sql, "r.made_at")} AS at, r.begins
        `.pipe(asSent),
        (all) => all.toSorted((one, other) => one.at - other.at),
      ),
    /** Whether a thread has ever sent something to a chat. */
    hasSentTo: (id: ConnectionId, channel: string, threadId: ThreadId) =>
      Effect.map(
        sql`
          SELECT 1 FROM plugin_chat.replies r JOIN plugin_chat.ties t ON t.id = r.tie_id
          WHERE r.thread_id = ${uuid(threadId)} AND t.connection_id = ${id} AND coalesce(t.channel, t.place) = ${channel}
            AND ${isThere} LIMIT 1
        `,
        (found) => found.length > 0,
      ),
    silences: (id: ThreadId) =>
      Effect.map(
        sql`SELECT sent_as AS "sentAs" FROM plugin_chat.silences WHERE thread_id = ${uuid(id)}`.pipe(asSilences),
        (all) => all.map(({ sentAs }) => sentAs),
      ),
    addSilence: Effect.fn("Replies.addSilence")(function* (id: ThreadId, sentAs: string) {
      yield* sql`
        INSERT INTO plugin_chat.silences (thread_id, sent_as) VALUES (${id}, ${sentAs}) ON CONFLICT DO NOTHING
      `;
    }),
  };
});
