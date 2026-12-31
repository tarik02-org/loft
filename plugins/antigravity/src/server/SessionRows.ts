import { rows } from "@loft/database/Store";
import { query } from "@loft/database/statements";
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
const change = <E>(statement: Effect.Effect<unknown, E>) => Effect.asVoid(query(Effect.orDie(statement)));

/** What there is of one session, whether it exists or not. */
export const makeSessionRows = Effect.fnUntraced(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  return {
    begin: (seed: string | undefined) =>
      change(sql`
        INSERT INTO plugin_antigravity.sessions (id, seed) VALUES (${id}, ${seed ?? null}) ON CONFLICT DO NOTHING
      `),
    find: Effect.map(
      sql`SELECT harness, there, seed FROM plugin_antigravity.sessions WHERE id = ${id}`.pipe(asSessions, query),
      ([session]) => session,
    ),
    /** Says which account has it, before there is anything. */
    livesIn: (harness: string | undefined) =>
      change(sql`UPDATE plugin_antigravity.sessions SET harness = ${harness ?? null} WHERE id = ${id}`),
    named: (there: string) => change(sql`UPDATE plugin_antigravity.sessions SET there = ${there} WHERE id = ${id}`),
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
    /** The agent has them for good, and with them what the session began with and all that nobody could give it before. */
    done: (ids: ReadonlyArray<string>) =>
      change(sql`
        WITH begun AS (UPDATE plugin_antigravity.sessions SET seed = NULL WHERE id = ${id})
        UPDATE plugin_antigravity.messages SET content = NULL
        WHERE session_id = ${id} AND n <= (
          SELECT max(n) FROM plugin_antigravity.messages WHERE session_id = ${id} AND id = ANY(${ids}::text[])
        )
      `),
    fail: (ids: ReadonlyArray<string>) =>
      change(sql`
        UPDATE plugin_antigravity.messages SET has_failed = true
        WHERE session_id = ${id} AND id = ANY(${ids}::text[])
      `),
    /** Forgets messages that no agent read, so that they can come again. */
    giveBack: (ids: ReadonlyArray<string>) =>
      change(sql`DELETE FROM plugin_antigravity.messages WHERE session_id = ${id} AND id = ANY(${ids}::text[])`),
    forget: change(sql`DELETE FROM plugin_antigravity.sessions WHERE id = ${id}`),
  };
});
