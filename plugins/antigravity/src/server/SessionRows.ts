import { rows } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { change, makeOutboxRows } from "@loft/plugin/server/HarnessSessions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

/** A message in the blocks of ACP. */
const Content = Schema.Array(
  Schema.Union([
    Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
    Schema.Struct({ type: Schema.Literal("image"), mimeType: Schema.String, data: Schema.String }),
  ]),
);
export type Content = typeof Content.Type;
const ContentText = Schema.fromJsonString(Content);
const encodeContent = Schema.encodeEffect(ContentText);

export interface KeptMessage {
  readonly id: string;
  readonly content: Content;
}

const asSessions = rows(
  Schema.Struct({
    harness: Schema.NullOr(Schema.String),
    there: Schema.NullOr(Schema.String),
    seed: Schema.NullOr(Schema.String),
  }),
);
const asMessages = rows(
  Schema.Struct({
    id: Schema.String,
    content: Schema.NullOr(ContentText),
    isSent: Schema.Boolean,
    hasFailed: Schema.Boolean,
  }),
);
/** What there is of one session, whether it exists or not. */
export const makeSessionRows = Effect.fnUntraced(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const base = yield* makeOutboxRows("plugin_antigravity", id);

  return {
    ...base,
    find: Effect.map(
      sql`SELECT harness, there, seed FROM plugin_antigravity.sessions WHERE id = ${id}`.pipe(asSessions, query),
      ([session]) => session,
    ),
    /** Keeps a message until the agent has it for good. Answers whether it is a new one. */
    keep: (message: KeptMessage) =>
      query(
        Effect.gen(function* () {
          const added = yield* sql`
            INSERT INTO plugin_antigravity.messages (session_id, id, content)
            VALUES (${id}, ${message.id}, ${yield* encodeContent(message.content)})
            ON CONFLICT DO NOTHING RETURNING id
          `;
          return added.length > 0;
        }),
      ),
    messages: sql`
      SELECT id, content, is_sent AS "isSent", has_failed AS "hasFailed" FROM plugin_antigravity.messages
      WHERE session_id = ${id} ORDER BY n
    `.pipe(asMessages, query),
    send: (ids: ReadonlyArray<string>) =>
      change(sql`
        UPDATE plugin_antigravity.messages SET is_sent = true WHERE session_id = ${id} AND id = ANY(${ids}::text[])
      `),
  };
});
