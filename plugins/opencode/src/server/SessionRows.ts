import { rows } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import type { RequestId } from "@loft/plugin/server/HarnessTools";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

/** A message as OpenCode takes it. */
const Content = Schema.Struct({
  text: Schema.String,
  files: Schema.Array(Schema.Struct({ uri: Schema.String, name: Schema.String })),
});
type Content = typeof Content.Type;
const ContentText = Schema.fromJsonString(Content);
const encodeContent = Schema.encodeEffect(ContentText);
const Request = Schema.fromJsonString(Schema.Union([Schema.String, Schema.Finite]));
const encodeRequest = Schema.encodeEffect(Request);

export interface KeptMessage {
  readonly id: string;
  /** What OpenCode calls it: by that it takes it once. */
  readonly there: string;
  readonly content: Content;
}

const asSessions = rows(
  Schema.Struct({
    harness: Schema.NullOr(Schema.String),
    there: Schema.NullOr(Schema.String),
    seed: Schema.NullOr(Schema.String),
    settled: Schema.NullOr(Schema.String),
  }),
);
const asMessages = rows(
  Schema.Struct({
    id: Schema.String,
    there: Schema.String,
    content: Schema.NullOr(ContentText),
    hasFailed: Schema.Boolean,
  }),
);
const asAsks = rows(Schema.Struct({ callId: Schema.String, request: Request }));

const change = <E>(statement: Effect.Effect<unknown, E>) => Effect.asVoid(query(Effect.orDie(statement)));

/** What there is of one session, whether it exists or not. */
export const makeSessionRows = Effect.fnUntraced(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  return {
    begin: (seed: string | undefined) =>
      change(sql`
        INSERT INTO plugin_opencode.sessions (id, seed) VALUES (${id}, ${seed ?? null}) ON CONFLICT DO NOTHING
      `),
    find: Effect.map(
      sql`SELECT harness, there, seed, settled FROM plugin_opencode.sessions WHERE id = ${id}`.pipe(asSessions, query),
      ([session]) => session,
    ),
    /** Says which account has it, before there is anything. */
    livesIn: (harness: string | undefined) =>
      change(sql`UPDATE plugin_opencode.sessions SET harness = ${harness ?? null} WHERE id = ${id}`),
    named: (there: string) => change(sql`UPDATE plugin_opencode.sessions SET there = ${there} WHERE id = ${id}`),
    settle: (message: string) => change(sql`UPDATE plugin_opencode.sessions SET settled = ${message} WHERE id = ${id}`),
    /** Keeps a message until OpenCode has it. Answers whether it is a new one. */
    keep: (message: KeptMessage) =>
      query(
        Effect.gen(function* () {
          const added = yield* sql`
            INSERT INTO plugin_opencode.messages (session_id, id, there, content)
            VALUES (${id}, ${message.id}, ${message.there}, ${yield* encodeContent(message.content)})
            ON CONFLICT DO NOTHING RETURNING id
          `;
          return added.length > 0;
        }),
      ),
    messages: sql`
      SELECT id, there, content, has_failed AS "hasFailed" FROM plugin_opencode.messages WHERE session_id = ${id} ORDER BY n
    `.pipe(asMessages, query),
    /** The agent has read it, and with it what the session began with and all that nobody could give it before. */
    taken: (message: string) =>
      change(sql`
        WITH begun AS (UPDATE plugin_opencode.sessions SET seed = NULL WHERE id = ${id})
        UPDATE plugin_opencode.messages SET content = NULL
        WHERE session_id = ${id} AND n <= (
          SELECT n FROM plugin_opencode.messages WHERE session_id = ${id} AND id = ${message}
        )
      `),
    fail: (ids: ReadonlyArray<string>) =>
      change(sql`
        UPDATE plugin_opencode.messages SET has_failed = true WHERE session_id = ${id} AND id = ANY(${ids}::text[])
      `),
    /** Forgets messages that no agent read, so that they can come again. */
    giveBack: (ids: ReadonlyArray<string>) =>
      change(sql`DELETE FROM plugin_opencode.messages WHERE session_id = ${id} AND id = ANY(${ids}::text[])`),
    asks: sql`
      SELECT call_id AS "callId", request FROM plugin_opencode.asks WHERE session_id = ${id}
    `.pipe(asAsks, query),
    ask: (callId: string, request: RequestId) =>
      change(
        Effect.flatMap(
          encodeRequest(request),
          (text) => sql`
            INSERT INTO plugin_opencode.asks (session_id, call_id, request) VALUES (${id}, ${callId}, ${text})
            ON CONFLICT (session_id, call_id) DO UPDATE SET request = excluded.request
          `,
        ),
      ),
    answered: (callId: string) =>
      change(sql`DELETE FROM plugin_opencode.asks WHERE session_id = ${id} AND call_id = ${callId}`),
    forget: change(sql`DELETE FROM plugin_opencode.sessions WHERE id = ${id}`),
  };
});

/** The password of an account's server, which is the same for as long as the account is there. */
export const passwordOf = Effect.fn("passwordOf")(function* (account: string, made: string) {
  const sql = yield* SqlClient.SqlClient;
  const asPasswords = rows(Schema.Struct({ password: Schema.String }));
  const [row] = yield* query(
    sql`
      INSERT INTO plugin_opencode.servers (account, password) VALUES (${account}, ${made})
      ON CONFLICT (account) DO UPDATE SET account = excluded.account RETURNING password
    `.pipe(asPasswords),
  );
  return row?.password ?? made;
});
