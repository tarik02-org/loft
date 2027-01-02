import { forkSession } from "@anthropic-ai/claude-agent-sdk";
import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { makeEntryParts, StoredParts } from "@loft/database/entryParts";
import { atomically, query } from "@loft/database/statements";
import { ImageType } from "@loft/domain/Attachment";
import { rows } from "@loft/database/Store";
import { ModelId, Price } from "@loft/domain/Model";
import { makeSessionBase } from "@loft/plugin/server/HarnessSessions";
import * as BinaryParts from "@loft/utils/BinaryParts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { queuedIn } from "./said.ts";

// What the SDK keeps of sessions: lines that only it understands, except for the few that `said.ts` knows. Loft gives
// them back as they came.

const Entry = Schema.fromJsonString(
  Schema.StructWithRest(
    Schema.Struct({
      type: Schema.String,
      uuid: Schema.optionalKey(Schema.String),
      timestamp: Schema.optionalKey(Schema.String),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
);
const decodeEntry = Schema.decodeUnknownEffect(Entry);
const encodeEntry = Schema.encodeEffect(Entry);

/** What the model is given of a message, as the API has it. */
const Content = Schema.fromJsonString(
  Schema.Array(
    Schema.Union([
      Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
      Schema.Struct({
        type: Schema.Literal("image"),
        source: Schema.Struct({ type: Schema.Literal("base64"), media_type: ImageType, data: Schema.String }),
      }),
    ]),
  ),
);
export type Content = typeof Content.Type;
const encodeContent = Schema.encodeEffect(Content);

/** The SDK names messages by UUIDs of its own form, so each gets one beside Loft's ID. */
export interface KeptMessage {
  readonly id: string;
  readonly uuid: string;
  readonly content: Content;
}

export interface Row {
  readonly n: number;
  readonly entry: SessionStoreEntry;
}

const asLines = rows(Schema.Struct({ n: Schema.Int, entry: Schema.String, parts: StoredParts }));
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Int, entry: Entry })));
/** Lines as the SDK wrote them. */
const asEntries = <E extends SqlError.SqlError>(statement: Effect.Effect<ReadonlyArray<unknown>, E>) =>
  Effect.flatMap(asLines(statement), (found) =>
    decodeRows(found.map(({ n, entry, parts }) => ({ n, entry: BinaryParts.putBack(entry, parts) }))),
  );
const asNumbers = rows(Schema.Struct({ n: Schema.Int }));
/** What a program worked with, and what that cost then. */
const RunModel = Schema.Struct({ id: ModelId, price: Schema.NullOr(Price) });
type RunModel = typeof RunModel.Type;
const encodeModel = Schema.encodeEffect(Schema.fromJsonString(RunModel));

const asSessions = rows(
  Schema.Struct({
    seed: Schema.NullOr(Schema.String),
    model: Schema.NullOr(RunModel),
    hasBegun: Schema.Boolean,
    harness: Schema.NullOr(Schema.String),
    line: Schema.NullOr(Schema.String),
    forkOf: Schema.NullOr(Schema.String),
    forkAt: Schema.NullOr(Schema.String),
  }),
);
const asSubpaths = rows(Schema.Struct({ subpath: Schema.String }));
const asPauses = rows(Schema.Struct({ isLast: Schema.NullOr(Schema.Boolean) }));
const asUuids = rows(Schema.Struct({ uuid: Schema.String }));
const asMessages = rows(Schema.Struct({ id: Schema.String, uuid: Schema.String, content: Schema.NullOr(Content) }));

export const entryPartsOf = (sql: SqlClient.SqlClient) =>
  makeEntryParts(sql, { schema: "plugin_claude", number: "n", line: "entry", type: "text" });

/** The lines of the conversation itself, and not of a helper's. */
const MAIN = "";

/** What there is of one session, whether it exists or not. */
export const makeSessionRows = Effect.fnUntraced(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);
  const { begin, livesIn } = yield* makeSessionBase("plugin_claude", id);
  const entryParts = entryPartsOf(sql);
  const parts = entryParts.read("e");
  const load = (subpath: string): Effect.Effect<ReadonlyArray<Row>> =>
    sql`
      SELECT e.n::float8 AS n, e.entry, ${parts} AS parts FROM plugin_claude.entries e
      WHERE e.session_id = ${id} AND e.subpath = ${subpath} ORDER BY e.n
    `.pipe(asEntries, query);
  /**
   * With the last line that somebody said. Where the program has the record, what was said is not kept here too: a line has
   * its name then, by which it is known, and only the totals stay.
   */
  const settle = (n: number, line?: string) =>
    query(sql`
      WITH settled AS (
        UPDATE plugin_claude.sessions SET
          settled = greatest(settled, ${n}), line = CASE WHEN harness IS NOT NULL THEN coalesce(${line ?? null}, line) END
        WHERE id = ${id} RETURNING harness
      )
      UPDATE plugin_claude.entries e SET entry = '' FROM settled s
      WHERE s.harness IS NOT NULL AND e.session_id = ${id} AND e.n <= ${n} AND e.entry <> '' AND e.n IS DISTINCT FROM (
        SELECT max(c.n) FROM plugin_claude.entries c
        WHERE c.session_id = ${id} AND c.uuid IS NULL AND c.entry LIKE '%"cost-state"%'
      )
    `);

  /** Where a program has the record, lines stay only until their turn is over. */
  const isHere = Effect.map(
    sql`SELECT 1 FROM plugin_claude.sessions WHERE id = ${id} AND harness IS NULL`,
    (found) => found.length > 0,
  );
  const write = Effect.fnUntraced(function* (subpath: string, entries: ReadonlyArray<SessionStoreEntry>) {
    let last = 0;
    for (const entry of entries) {
      const whole = yield* encodeEntry(entry);
      const taken = BinaryParts.takeOut(whole);
      const isApart = taken.parts.length > 0 && (yield* isHere);
      const written = sql`
        INSERT INTO plugin_claude.entries (session_id, subpath, uuid, message_uuid, entry) VALUES (
          ${id}, ${subpath}, ${entry.uuid ?? null}, ${queuedIn(entry) ?? null}, ${isApart ? taken.rest : whole}
        )
        ON CONFLICT (session_id, subpath, uuid) DO NOTHING RETURNING n
      `;
      const more = isApart
        ? sql`, ${entryParts.write(
            id,
            taken.parts.map((part) => ({ ...part, line: 0 })),
            sql`(SELECT n FROM line)`,
          )}`
        : sql``;
      const [row] = yield* sql`WITH line AS (${written})${more} SELECT n::float8 AS n FROM line`.pipe(asNumbers);
      last = row?.n ?? last;
    }
    return last;
  }, query);

  return {
    begin,
    /** Whether anything is written yet, and what it is to be told first; nothing if there is no such session. */
    find: Effect.map(
      sql`
        SELECT s.seed, s.model, s.harness, s.line, s.fork_of AS "forkOf", s.fork_at AS "forkAt",
          s.line IS NOT NULL OR EXISTS (
            SELECT 1 FROM plugin_claude.entries e
            WHERE e.session_id = s.id AND e.subpath = ${MAIN} AND e.uuid IS NOT NULL
          ) AS "hasBegun"
        FROM plugin_claude.sessions s WHERE s.id = ${id}
      `.pipe(asSessions, query),
      ([session]) => session,
    ),
    livesIn,
    /** Begins it with what another one had at a line, which only the program that has that one can read. */
    beginFork: (harness: string, { native, at }: { readonly native: string; readonly at: string }) =>
      Effect.asVoid(
        query(sql`
          INSERT INTO plugin_claude.sessions (id, harness, fork_of, fork_at) VALUES (${id}, ${harness}, ${native}, ${at})
          ON CONFLICT DO NOTHING
        `),
      ),
    /** A program begins to work with this model. */
    runsOn: (model: RunModel) =>
      query(
        Effect.gen(function* () {
          yield* sql`UPDATE plugin_claude.sessions SET model = ${yield* encodeModel(model)}::text::jsonb WHERE id = ${id}`;
        }),
      ),
    load,
    /** Adds lines after those there are, each once, and answers with the number of the last. Failing `guard` adds none. */
    append: <E>(guard: Effect.Effect<void, E>, subpath: string, entries: ReadonlyArray<SessionStoreEntry>) =>
      Effect.andThen(guard, write(subpath, entries)).pipe(atomically, provideSql),
    subpaths: Effect.map(
      sql`
        SELECT DISTINCT subpath FROM plugin_claude.entries WHERE session_id = ${id} AND subpath <> ${MAIN}
      `.pipe(asSubpaths, query),
      (found) => found.map(({ subpath }) => subpath),
    ),
    /** The lines since the last turn whose end Loft was told of. */
    unsettled: sql`
      SELECT e.n::float8 AS n, e.entry, ${parts} AS parts
      FROM plugin_claude.entries e JOIN plugin_claude.sessions s ON s.id = e.session_id
      WHERE s.id = ${id} AND e.subpath = ${MAIN} AND e.n > s.settled ORDER BY e.n
    `.pipe(asEntries, query),
    settle,
    /** The turn is left at this line, between two steps. */
    pauseAt: (uuid: string) =>
      Effect.asVoid(query(sql`UPDATE plugin_claude.sessions SET paused_at = ${uuid} WHERE id = ${id}`)),
    /**
     * Whether the turn was left so and nothing came after it. Said once: what stops the server at the same step again is
     * not gone on with without a word.
     */
    takePause: Effect.map(
      query(
        sql`
        WITH paused AS (SELECT id, paused_at FROM plugin_claude.sessions WHERE id = ${id} AND paused_at IS NOT NULL FOR UPDATE)
        UPDATE plugin_claude.sessions s SET paused_at = NULL FROM paused p
        WHERE s.id = p.id
        RETURNING p.paused_at = (
          SELECT e.uuid FROM plugin_claude.entries e
          WHERE e.session_id = p.id AND e.subpath = ${MAIN} AND e.uuid IS NOT NULL ORDER BY e.n DESC LIMIT 1
        ) AS "isLast"
      `.pipe(asPauses),
      ),
      ([pause]) => pause?.isLast === true,
    ),
    /** The last line that has the totals so far. */
    costs: Effect.map(
      sql`
        SELECT e.n::float8 AS n, e.entry, ${parts} AS parts FROM plugin_claude.entries e
        WHERE e.session_id = ${id} AND e.subpath = ${MAIN} AND e.uuid IS NULL AND e.entry LIKE '%"cost-state"%'
        ORDER BY e.n DESC LIMIT 1
      `.pipe(asEntries, query),
      ([row]) => row?.entry,
    ),
    /** Which of these the session has, as a line or as what a line took in. */
    known: (uuids: ReadonlyArray<string>) =>
      Effect.map(
        sql`
          SELECT u.uuid FROM unnest(${uuids}::text[]) AS u (uuid) WHERE EXISTS (
            SELECT 1 FROM plugin_claude.entries e
            WHERE e.session_id = ${id} AND (e.uuid = u.uuid OR e.message_uuid = u.uuid)
          )
        `.pipe(asUuids, query),
        (found) => new Set(found.map(({ uuid }) => uuid)),
      ),
    /** Keeps a message until the session has it. Answers whether it is a new one. */
    keepMessage: (message: KeptMessage) =>
      query(
        Effect.gen(function* () {
          const added = yield* sql`
            INSERT INTO plugin_claude.messages (session_id, id, uuid, content)
            VALUES (${id}, ${message.id}, ${message.uuid}, ${yield* encodeContent(message.content)})
            ON CONFLICT DO NOTHING RETURNING id
          `;
          return added.length > 0;
        }),
      ),
    /** All messages of the session in their order, those that it is still to be given with what they say. */
    messages: Effect.map(
      sql`
        SELECT id, uuid, content FROM plugin_claude.messages WHERE session_id = ${id} ORDER BY n
      `.pipe(asMessages, query),
      (found) =>
        found.map(({ content, ...message }): Omit<KeptMessage, "content"> & { readonly content: Content | undefined } =>
          Object.assign(message, { content: content ?? undefined }),
        ),
    ),
    /** Lets go of what messages say: the session has them, or nobody waits for an answer any more. */
    dropMessages: (uuids: ReadonlyArray<string>) =>
      uuids.length === 0
        ? Effect.void
        : Effect.asVoid(
            query(sql`
              UPDATE plugin_claude.messages SET content = NULL
              WHERE session_id = ${id} AND uuid = ANY(${uuids}::text[])
            `),
          ),
    /** Forgets messages that the agent never read, so that they can come again. */
    giveBackMessages: (uuids: ReadonlyArray<string>) =>
      uuids.length === 0
        ? Effect.void
        : Effect.asVoid(
            query(sql`
              DELETE FROM plugin_claude.messages WHERE session_id = ${id} AND uuid = ANY(${uuids}::text[])
            `),
          ),
    /** Begins it with these lines, which another one had. */
    copy: (entries: ReadonlyArray<SessionStoreEntry>) =>
      Effect.andThen(
        begin(undefined),
        Effect.flatMap(write(MAIN, entries), (n) => settle(n)),
      ).pipe(atomically, provideSql),
    forget: entryParts.forget(id),
  };
});
export type SessionRows = Effect.Success<ReturnType<typeof makeSessionRows>>;

/** The same lines, as if another session had written them. */
export const renamed = (entries: ReadonlyArray<SessionStoreEntry>, from: string, to: string) =>
  Effect.orDie(
    Effect.forEach(entries, (entry) =>
      Effect.flatMap(encodeEntry(entry), (text) => decodeEntry(text.replaceAll(from, to))),
    ),
  );

/** Begins a session with what another one knew at a line of it. Answers whether that is there. */
export const forkRows = Effect.fn("forkRows")(function* (
  { native, at }: { readonly native: string; readonly at: string },
  id: string,
) {
  const [from, to] = [yield* makeSessionRows(native), yield* makeSessionRows(id)];
  const harness = (yield* from.find)?.harness;
  if (typeof harness === "string") {
    yield* to.beginFork(harness, { native, at });
    return true;
  }
  const known = (yield* from.load(MAIN)).map(({ entry }) => entry);
  if (!known.some(({ uuid }) => uuid === at)) {
    return false;
  }
  const copied: Array<SessionStoreEntry> = [];
  const forked = yield* Effect.promise(() =>
    forkSession(native, {
      upToMessageId: at,
      sessionStore: {
        load: ({ subpath }) => Promise.resolve(subpath === undefined ? known : null),
        append: (_key, entries) => {
          copied.push(...entries);
          return Promise.resolve();
        },
      },
    }),
  );
  // The SDK chooses the name of a fork. With Loft's, one that was made before the server stopped is found again.
  yield* to.copy(yield* renamed(copied, forked.sessionId, id));
  return true;
});
