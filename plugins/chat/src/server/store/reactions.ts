import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { ReplyId } from "./replies.ts";

/** What somebody has put on a message that an agent wrote. */
export const HeardReaction = Schema.Struct({
  replyId: Schema.String,
  messageId: Schema.String,
  emoji: Schema.String,
  /** None for the owner. */
  name: Schema.NullOr(Schema.String),
  /** How the message begins. */
  words: Schema.String,
  /** What people call its place. */
  called: Schema.String,
});
export type HeardReaction = typeof HeardReaction.Type;

export interface NewReaction {
  readonly replyId: ReplyId;
  readonly messageId: string;
  readonly userId: string;
  readonly emoji: string;
}

const asReactions = rows(HeardReaction);

/** Which reactions there are now on what agents have written. */
export const makeReactions = Effect.fn("makeReactions")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    add: Effect.fn("Reactions.add")(function* (
      { replyId, messageId, userId, emoji }: NewReaction,
      { name, words }: Pick<HeardReaction, "name" | "words">,
    ) {
      yield* sql`
        INSERT INTO plugin_chat.reactions (reply_id, message_id, user_id, emoji, name, words, made_at)
        VALUES (${replyId}, ${messageId}, ${userId}, ${emoji}, ${name}, ${words}, ${yield* now}) ON CONFLICT DO NOTHING
      `;
    }),
    remove: Effect.fn("Reactions.remove")(function* ({ replyId, messageId, userId, emoji }: NewReaction) {
      yield* sql`
        DELETE FROM plugin_chat.reactions
        WHERE reply_id = ${replyId} AND message_id = ${messageId} AND user_id = ${userId} AND emoji = ${emoji}
      `;
    }),
    /** On what a thread has written, in the order in which they came. */
    ofThread: (id: ThreadId) =>
      asReactions(sql`
        SELECT a.reply_id::text AS "replyId", a.message_id AS "messageId", a.emoji, a.name, a.words,
          coalesce(t.called, 'a chat') AS called
        FROM plugin_chat.reactions a JOIN plugin_chat.replies r ON r.id = a.reply_id
          JOIN plugin_chat.ties t ON t.id = r.tie_id
        WHERE r.thread_id = ${uuid(id)} ORDER BY a.made_at, a.user_id, a.emoji
      `),
  };
});
