import { oncePerMoment } from "@loft/database/Moment";
import { partOf } from "@loft/database/statements";
import { ask, makeAtomically, makeFitting, millisOf, orDieAway, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { EngineSessionId } from "@loft/domain/Engine";
import { NotFound } from "@loft/domain/error";
import { ProjectId } from "@loft/domain/Project";
import { MESSAGE_KINDS } from "@loft/domain/Thread";
import type { BranchId, ThreadId } from "@loft/domain/Thread";
import {
  ContextPart,
  ContextRevision,
  INSTRUCTIONS_CONTEXT_ID,
  PartHandover,
  PartSource,
} from "@loft/domain/ThreadContext";
import type { PartPlace, PartName, PieceName } from "@loft/domain/ThreadContext";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import { makeBoard } from "../changes/board.ts";
import { Changes } from "../changes/Changes.ts";
import { Attachments } from "../files/Attachments.ts";
import { pathsOf } from "../files/attachmentPaths.ts";
import { History } from "../history/History.ts";
import type { PluginNews } from "../history/History.ts";
import { makeLines } from "../history/lines.ts";
import { textOf } from "../history/parts.ts";
import { boundaryOf } from "../history/render/message.ts";
import { SessionStore } from "../history/SessionStore.ts";
import type { Session } from "../history/SessionStore.ts";
import { SessionStoreLive } from "../history/SessionStoreLive.ts";
import { storeContents } from "../history/store.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Contexts } from "./Contexts.ts";
import type { Inherited, News, Tools } from "./Contexts.ts";
import { INSTRUCTIONS_ORDER, INSTRUCTIONS_PREFIX, LOFT, RECORDED } from "./part.ts";
import type { LeftOut, Part } from "./part.ts";
import { isFromEngine, piecesOf, readPiece, sharesOf, wholeSize } from "./pieces.ts";

const SUMMARY = "summary";

const { state: _state, ...ofPart } = ContextPart.fields;

export const StoredPart = Schema.Struct({
  ...ofPart,
  sessionId: EngineSessionId,
  isDeferred: Schema.Boolean,
  /** The last position of the thread when it was told. */
  position: Schema.Int,
});
export type StoredPart = typeof StoredPart.Type;

export const KnownPart = Schema.Struct({
  id: Schema.String,
  source: PartSource,
  title: Schema.String,
  /** None for one that was summed up, or that has told nothing yet. */
  bytes: Schema.NullOr(Schema.Uint8Array),
  isSummedUp: Schema.Boolean,
  /** Of one that tells what has changed. */
  known: Schema.NullOr(Schema.Json),
});
export type KnownPart = typeof KnownPart.Type;

/** Where what an agent knows begins anew, or something is told with it. */
export const MarkKind = Schema.Literals([...MESSAGE_KINDS, "Handover", "Compaction"]);

export const Mark = Schema.Struct({
  kind: MarkKind,
  position: Schema.Int,
  /** Of a summary: from where on the agent has all as it was. */
  keepsFrom: Schema.NullOr(Schema.Int),
});
/** A message, a handover or a summary: where what an agent knows begins anew, or something is told with it. */
export type Mark = typeof Mark.Type;

export const MessageAt = Schema.Struct({
  projectId: ProjectId,
  /** The position of the message before; 0 without one. */
  before: Schema.Int,
  /** What it was sent as; none for what is no message. */
  id: Schema.NullOr(Schema.String),
});
export type MessageAt = typeof MessageAt.Type;

const encodeSource = Schema.encodeSync(Schema.fromJsonString(PartSource));
const encodeHandover = Schema.encodeSync(Schema.fromJsonString(PartHandover));
const encodeKnown = Schema.encodeSync(Schema.fromJsonString(Schema.Struct({ details: Schema.Json })));

const InstructedPart = Schema.Struct({
  id: Schema.NullOr(Schema.String),
  source: Schema.NullOr(PartSource),
  title: Schema.NullOr(Schema.String),
  bytes: Schema.NullOr(Schema.Uint8Array),
});

const KnownOnly = Schema.Struct({
  known: Schema.NullOr(Schema.Json),
  isSummedUp: Schema.Boolean,
});

const asKnownOnly = rows(KnownOnly);
const asStored = rows(StoredPart);
const asShown = rows(ContextPart);
const asTexts = rows(Schema.Struct({ bytes: Schema.Uint8Array }));
const asInstructedParts = rows(InstructedPart);
const asRevisions = rows(ContextRevision);
const asMarks = rows(Mark);
const asTimes = rows(Schema.Struct({ at: Schema.Finite }));
const asCounts = rows(Schema.Struct({ count: Schema.Int }));
const asMessages = rows(MessageAt);

/**
 * What is known with a message part lives in `details` under `{ details: known }` so `was` (before the last text) and
 * `at` (its position) can stand beside any JSON value. Older rows also have `way: "changes"`, which queries ignore.
 */
const detailsOf = ({ known, handover }: Pick<Part, "handover" | "known">): string | null =>
  known !== undefined ? encodeKnown({ details: known }) : handover === undefined ? null : encodeHandover(handover);

/**
 * The table `session_parts`: what sessions of engines were told beside the conversation, see
 * `docs/internals/context.md`. And what has to be known of the conversation to say what of that a session still has.
 */
export const makeContextQueries = Effect.fn("makeContextQueries")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { lineOf, visible } = makeLines(sql);
  const fitting = (yield* makeFitting())("session_parts", KnownPart);
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);
  const shownItems = visible(sql`items`, sql`o.position`);
  const handover = sql`CASE WHEN p.place <> 'message' THEN p.details END`;

  const write = Effect.fnUntraced(function* (
    sessionId: EngineSessionId,
    place: PartPlace,
    parts: ReadonlyArray<Part | LeftOut | Tools>,
  ) {
    const time = yield* now;
    const texts = parts.map((part) =>
      "text" in part && part.text !== "" ? new TextEncoder().encode(part.text) : null,
    );
    yield* provideSql(storeContents(texts.flatMap((bytes) => bytes ?? [])));
    for (const [ordinal, part] of parts.entries()) {
      const bytes = texts[ordinal] ?? null;
      yield* sql`
        INSERT INTO session_parts AS p (
          session_id, place, id, ordinal, source, title, hash, is_deferred, problem, details, position, told_at
        )
        SELECT id, ${place}, ${part.id}, ${ordinal}, ${encodeSource(part.source)}::text::jsonb, ${part.title},
          sha256(${bytes}::bytea), ${"isDeferred" in part && part.isDeferred}, ${"problem" in part ? part.problem : null},
          ${detailsOf(part)}::text::jsonb,
          coalesce((SELECT last_position FROM threads t WHERE t.id = s.thread_id), 0), ${time}
        FROM engine_sessions s WHERE id = ${sessionId}
        ON CONFLICT (session_id, place, id) DO UPDATE SET
          ordinal = excluded.ordinal, source = excluded.source, title = excluded.title,
          is_deferred = excluded.is_deferred, problem = excluded.problem,
          -- What went with an earlier message is still there when it could not be asked for now, or had nothing to say.
          details = CASE WHEN excluded.problem IS NOT NULL AND excluded.place = 'message' THEN p.details
            WHEN excluded.place = 'message' AND p.details IS NOT NULL THEN excluded.details || jsonb_build_object('was',
              -- What was told at the same place went with messages that the agent has or has not together.
              CASE WHEN excluded.hash IS NULL OR (p.hash IS NOT NULL AND p.position = excluded.position)
                THEN p.details->'was' ELSE p.details - 'was' || jsonb_build_object('at', p.position) END)
            ELSE excluded.details END,
          hash = CASE WHEN excluded.hash IS NULL AND excluded.place = 'message' THEN p.hash ELSE excluded.hash END,
          position = CASE WHEN excluded.hash IS NULL THEN p.position ELSE excluded.position END,
          told_at = CASE WHEN p.hash IS NOT DISTINCT FROM excluded.hash OR excluded.hash IS NULL
            THEN p.told_at ELSE excluded.told_at END
      `;
    }
  });

  /** One that has told nothing yet is there only for what is known. */
  const isSaid = sql`NOT (p.place = 'message' AND p.hash IS NULL AND p.problem IS NULL)`;

  return {
    all: sql`
      SELECT p.session_id::text AS "sessionId", p.place, p.id, p.source, p.title, coalesce(c.size, 0) AS size, p.problem,
        ${handover} AS handover, p.is_deferred AS "isDeferred", p.position::float8 AS position,
        ${millisOf(sql, "p.told_at")} AS "toldAt"
      FROM session_parts p LEFT JOIN contents c ON c.hash = p.hash WHERE ${isSaid} ORDER BY p.session_id, p.place, p.ordinal, p.id
    `.pipe(asStored),
    replace: Effect.fn("Contexts.replace")(function* (
      sessionId: EngineSessionId,
      place: PartPlace,
      parts: ReadonlyArray<Part | LeftOut | Tools>,
    ) {
      yield* sql`
        DELETE FROM session_parts
        WHERE session_id = ${sessionId} AND place = ${place} AND NOT id = ANY(${parts.map(({ id }) => id)}::text[])
      `;
      yield* write(sessionId, place, parts);
    }, partOf(sql.withTransaction)),
    add: Effect.fn("Contexts.add")(
      (sessionId: EngineSessionId, place: PartPlace, parts: ReadonlyArray<Part>) => write(sessionId, place, parts),
      partOf(sql.withTransaction),
    ),
    tell: Effect.fn("Contexts.tell")(function* (sessionId: EngineSessionId, { told, leftOut, gone }: News) {
      yield* sql`
        DELETE FROM session_parts WHERE session_id = ${sessionId} AND place = 'message' AND id = ANY(${gone}::text[])
      `;
      yield* write(sessionId, "message", [...told, ...leftOut]);
      // What was left out before and is not now: the agent has it as it is, or there is nothing to say.
      const still = leftOut.map(({ id }) => id);
      yield* sql`
        DELETE FROM session_parts WHERE session_id = ${sessionId} AND place = 'message' AND hash IS NULL
          AND details IS NULL AND NOT id = ANY(${still}::text[])
      `;
      yield* sql`
        UPDATE session_parts SET problem = NULL WHERE session_id = ${sessionId} AND place = 'message'
          AND problem IS NOT NULL AND NOT id = ANY(${still}::text[])
      `;
    }, partOf(sql.withTransaction)),
    text: (sessionId: EngineSessionId, place: PartPlace, id: string) =>
      Effect.map(
        sql`
          SELECT c.bytes FROM session_parts p JOIN contents c ON c.hash = p.hash
          WHERE p.session_id = ${sessionId} AND p.place = ${place} AND p.id = ${id}
        `.pipe(asTexts),
        ([part]) => part?.bytes,
      ),
    instructions: (sessionId: EngineSessionId) =>
      Effect.map(
        sql`
          WITH any_part AS (
            SELECT 1 FROM session_parts WHERE session_id = ${sessionId} AND place = 'instructions' LIMIT 1
          )
          SELECT p.id, p.source, p.title, c.bytes
          FROM any_part
          LEFT JOIN session_parts p
            ON p.session_id = ${sessionId} AND p.place = 'instructions'
            AND (p.id = ${INSTRUCTIONS_ORDER} OR p.id LIKE ${`${INSTRUCTIONS_PREFIX}%`})
          LEFT JOIN contents c ON c.hash = p.hash
          ORDER BY p.ordinal, p.id
        `.pipe(asInstructedParts),
        (found): ReadonlyArray<Part> | undefined =>
          found.length === 0
            ? undefined
            : found.flatMap(({ id, source, title, bytes }) =>
                id === null || source === null || title === null || bytes === null
                  ? []
                  : [{ id, source, title, text: textOf(bytes) }],
              ),
      ),
    toldFrom: (sessionId: EngineSessionId, position: number) =>
      sql`
        WITH line AS (
          SELECT b.id, b.seq FROM engine_sessions s
          JOIN engine_sessions b ON b.id = s.id OR (b.branch_id = s.branch_id AND b.seq < s.seq)
          WHERE s.id = ${sessionId}
        )
        SELECT p.id, p.source, p.title, c.bytes, l.id <> ${sessionId} OR p.position < ${position} AS "isSummedUp",
          p.details->'details' AS known
        FROM line l JOIN session_parts p ON p.session_id = l.id AND p.place = 'message'
        LEFT JOIN contents c ON c.hash = p.hash AND l.id = ${sessionId} AND p.position >= ${position}
        WHERE c.hash IS NOT NULL OR (p.details IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM line later JOIN session_parts o ON o.session_id = later.id AND o.place = 'message'
          WHERE later.seq > l.seq AND o.id = p.id AND o.details IS NOT NULL
        ))
        ORDER BY p.ordinal, p.id
      `.pipe(fitting),
    knownPart: (sessionId: EngineSessionId, id: string, position: number) =>
      Effect.map(
        sql`
          WITH line AS (
            SELECT b.id, b.seq FROM engine_sessions s
            JOIN engine_sessions b ON b.id = s.id OR (b.branch_id = s.branch_id AND b.seq < s.seq)
            WHERE s.id = ${sessionId}
          )
          SELECT p.details->'details' AS known, l.id <> ${sessionId} OR p.position < ${position} AS "isSummedUp"
          FROM line l JOIN session_parts p ON p.session_id = l.id AND p.place = 'message'
          WHERE p.id = ${id} AND p.details IS NOT NULL
          ORDER BY l.seq DESC LIMIT 1
        `.pipe(asKnownOnly),
        ([part]) => part,
      ),
    lastSaid: (id: ThreadId) =>
      sql`
        SELECT ${millisOf(sql, "i.created_at")} AS at FROM branches b JOIN items i ON i.branch_id = b.id
        WHERE b.thread_id = ${uuid(id)} AND i.session_id IS NOT NULL ORDER BY i.position DESC LIMIT 1
      `.pipe(
        asTimes,
        Effect.map(([last]) => last?.at),
      ),
    forgetFrom: Effect.fn("Contexts.forgetFrom")(function* (sessionId: EngineSessionId, position: number) {
      yield* sql`
        DELETE FROM session_parts WHERE session_id = ${sessionId} AND place = 'message' AND position >= ${position}
          AND (details IS NULL OR (hash IS NOT NULL AND details->>'was' IS NULL))
      `;
      yield* sql`
        UPDATE session_parts SET details = details->'was', hash = NULL, position = (details->'was'->>'at')::bigint
        WHERE session_id = ${sessionId} AND place = 'message' AND position >= ${position} AND hash IS NOT NULL
      `;
    }, partOf(sql.withTransaction)),
    inherit: Effect.fn("Contexts.inherit")(function* ({ to, from, position }: Inherited) {
      // One that was told right there went with a message that was still queued behind it.
      yield* sql`
        INSERT INTO session_parts (session_id, place, id, ordinal, source, title, is_deferred, details, position, told_at)
        SELECT ${to}, place, id, ordinal, source, title, is_deferred, details->'was', (details->'was'->>'at')::bigint, told_at
        FROM session_parts WHERE session_id = ${from} AND place = 'message' AND position >= ${position}
          AND (details->'was'->>'at')::bigint <= ${position}
        ON CONFLICT DO NOTHING
      `;
      yield* sql`
        INSERT INTO session_parts (
          session_id, place, id, ordinal, source, title, hash, is_deferred, problem, details, position, told_at
        )
        SELECT ${to}, place, id, ordinal, source, title, hash, is_deferred, problem, details, position, told_at
        FROM session_parts WHERE session_id = ${from} AND (
          place = 'beginning' OR (place = 'message' AND (hash IS NOT NULL OR details IS NOT NULL) AND position <= ${position})
        )
        ON CONFLICT DO NOTHING
      `;
    }),
    shown: (sessionId: EngineSessionId, summedUpTo: number) =>
      sql`
        SELECT p.place, p.id, p.source, p.title, coalesce(c.size, 0) AS size, p.problem, ${handover} AS handover,
          CASE WHEN p.is_deferred THEN 'deferred'
            WHEN p.place IN ('beginning', 'message') AND p.position < ${summedUpTo} THEN 'summedUp'
            ELSE 'here' END AS state,
          ${millisOf(sql, "p.told_at")} AS "toldAt"
        FROM session_parts p LEFT JOIN contents c ON c.hash = p.hash
        WHERE p.session_id = ${sessionId} AND ${isSaid}
        ORDER BY array_position(ARRAY['instructions', 'tools', 'beginning', 'message'], p.place), p.ordinal, p.id
      `.pipe(asShown),

    revision: (id: ThreadId) =>
      Effect.map(
        asRevisions(sql`
          SELECT b.id::text AS "branchId", t.last_position::float8 AS position
          FROM threads t JOIN branches b ON b.thread_id = t.id AND b.is_current
          WHERE t.id = ${uuid(id)}
        `),
        ([found]) => found,
      ),
    marks: (branchId: BranchId, after: number) =>
      sql`
        WITH RECURSIVE ${lineOf({ branchId })}
        SELECT o.kind, o.position::float8 AS position, (o.head->>'keepsFrom')::float8 AS "keepsFrom"
        FROM ${shownItems}
        WHERE o.kind = ANY(${MarkKind.literals}::text[]) AND o.position > ${after}
        ORDER BY o.position DESC
      `.pipe(asMarks),
    countSpoken: (branchId: BranchId, before: number) =>
      Effect.map(
        sql`
          WITH RECURSIVE ${lineOf({ branchId })}
          SELECT count(*)::integer AS count FROM ${shownItems}
          WHERE o.kind IN ('User', 'Assistant') AND o.position < ${before}
        `.pipe(asCounts),
        ([spoken]) => spoken?.count ?? 0,
      ),
    messageAt: (id: ThreadId, branchId: BranchId, position: number) =>
      Effect.map(
        sql`
          WITH RECURSIVE ${lineOf({ branchId })}, shown AS (
            SELECT o.kind, o.position, o.branch_id FROM ${shownItems}
          )
          SELECT t.project_id::text AS "projectId", coalesce((
            SELECT max(position) FROM shown
            WHERE position < ${position} AND kind = ANY(${[...MESSAGE_KINDS, "Handover"]}::text[])
          ), 0)::float8 AS before, (
            SELECT m.id::text FROM shown s JOIN branches b ON b.id = s.branch_id
            JOIN thread_inbox m ON m.thread_id = b.thread_id AND m.position = s.position
            WHERE s.position = ${position} LIMIT 1
          ) AS id
          FROM threads t WHERE t.id = ${uuid(id)}
        `.pipe(asMessages),
        ([message]) => message,
      ),
  };
});
export type ContextQueries = Effect.Success<ReturnType<typeof makeContextQueries>>;

export const storedContextParts = Effect.flatMap(makeContextQueries(), ({ all }) => all);

/** What a session knows of the conversation as it was, and not because it was told or in a summary. */
interface Knowing {
  /** Nothing if nobody has run the thread's agent there yet. */
  readonly sessionId: EngineSessionId | undefined;
  readonly began: number;
  /** Of what it was only told, the first and the last positions. */
  readonly missed: ReadonlyArray<readonly [number, number]>;
  /** The position of its last summary; 0 without one. */
  readonly summary: number;
  /** The first that it has beside that; without a summary, the first after it began. */
  readonly first: number;
  /** The last message before that: what plugins put there since came with the next one. */
  readonly message: number;
}
const isMissed = ({ missed }: Pick<Knowing, "missed">, position: number) =>
  missed.some(([first, last]) => position >= first && position <= last);

export const makeContexts = Effect.fn("makeContexts")(function* (store: ContextQueries) {
  const sessions = yield* SessionStore;
  const atomically = yield* makeAtomically();
  const history = yield* History;
  const { threads: changed } = yield* Changes;
  const written = makeBoard<ReadonlySet<ThreadId> | "all">();
  yield* changed.pipe(Stream.runForEach(written.tell), Effect.forkScoped);
  const { readingOf } = (yield* PluginRegistry).kinds;
  const attachments = yield* Attachments;

  /** Of a session, by what its branch shows. */
  const knowingOf = Effect.fnUntraced(function* (branchId: BranchId, session: Session | undefined) {
    const { id: sessionId, began = 0, missed = [] } = session ?? {};
    const known = { sessionId, began, missed };
    const shown = yield* ask(store.marks(branchId, began));
    const summary = shown.find(({ kind, position }) => kind === "Compaction" && !isMissed(known, position));
    const first = summary === undefined ? known.began + 1 : (summary.keepsFrom ?? summary.position);
    const message = shown.find(({ kind, position }) => kind !== "Compaction" && position < first);
    return {
      ...known,
      summary: summary?.position ?? 0,
      first,
      message: message?.position ?? known.began,
    } satisfies Knowing;
  });
  /** Of the session that the last message of a branch went to. */
  const lastKnowing = (branchId: BranchId) =>
    Effect.flatMap(ask(sessions.last(branchId)), (session) => knowingOf(branchId, session));

  /** What a branch shows after a position, without the long texts that an engine told. */
  const readAfter = Effect.fnUntraced(function* (branchId: BranchId, position: number) {
    const heads = yield* history.headsAfter(branchId, position);
    const cut = heads.filter(({ content, parts }) => parts.length > 0 && !isFromEngine(content));
    const whole = new Map(
      (yield* history.itemsAt(
        branchId,
        cut.map((item) => item.position),
      )).map((item) => [item.position, { ...item, parts: [] }]),
    );
    return heads.map((head) => whole.get(head.position) ?? head);
  });

  /** Whether something in a thread may be another than before, at first and whenever it is written. */
  const stepsOf = Effect.fnUntraced(function* (id: ThreadId) {
    // Before the first read, so nothing written in between is missed.
    const { take } = yield* written.read<true>((piece, threads) =>
      piece === true || threads === "all" || threads.has(id) ? true : undefined,
    );
    return Stream.concat(Stream.succeed(true), Stream.fromEffectRepeat(take));
  });

  const revisionOf = Effect.fnUntraced(function* (id: ThreadId) {
    return (yield* ask(store.revision(id))) ?? (yield* new NotFound({ entity: "Thread", id }));
  });

  /** As several are told by it before a message. */
  const lastSaid = oncePerMoment((id: ThreadId) => Effect.map(ask(store.lastSaid(id)), (at) => ({ at })));

  const write = (change: Effect.Effect<void, SqlError.SqlError>) => orDieAway(atomically(change));

  const instructed = Effect.fn("Contexts.instructed")(
    (sessionId: EngineSessionId, parts: ReadonlyArray<Part | LeftOut>) =>
      write(store.replace(sessionId, "instructions", parts)),
  );
  const instructions = Effect.fn("Contexts.instructions")((sessionId: EngineSessionId) =>
    ask(store.instructions(sessionId)),
  );

  const knownInstructions = Effect.fn("Contexts.knownInstructions")(function* (id: ThreadId) {
    const { branchId } = yield* revisionOf(id);
    const { sessionId, summary: summedAt, first } = yield* lastKnowing(branchId);
    if (sessionId === undefined) {
      return undefined;
    }

    const prompt = yield* ask(store.instructions(sessionId));
    if (prompt === undefined) {
      return undefined;
    }

    const entry = yield* ask(store.knownPart(sessionId, INSTRUCTIONS_CONTEXT_ID, summedAt > 0 ? first : 0));
    return {
      prompt,
      known: entry?.known ?? undefined,
      isForgotten: entry?.isSummedUp === true,
    };
  });

  const equipped = Effect.fn("Contexts.equipped")((sessionId: EngineSessionId, tools: ReadonlyArray<Tools>) =>
    write(store.replace(sessionId, "tools", tools)),
  );

  const beganInContexts = Effect.fn("Contexts.began")((sessionId: EngineSessionId, part: Part) =>
    write(store.add(sessionId, "beginning", [part])),
  );

  const beginning = Effect.fn("Contexts.beginning")(function* (sessionId: EngineSessionId, id: string = RECORDED) {
    const bytes = yield* ask(store.text(sessionId, "beginning", id));
    return bytes === undefined ? undefined : textOf(bytes);
  });

  const told = Effect.fn("Contexts.told")((sessionId: EngineSessionId, news: News) =>
    write(store.tell(sessionId, news)),
  );

  const knownInContexts = Effect.fn("Contexts.known")(function* (sessionId: EngineSessionId) {
    const session = yield* ask(sessions.get(sessionId));
    const knowing =
      session === undefined || session.branchId === null ? undefined : yield* knowingOf(session.branchId, session);
    const isSummedUp = knowing !== undefined && knowing.summary > 0;
    const known = yield* ask(store.toldFrom(sessionId, isSummedUp ? knowing.first : 0));
    return {
      parts: known.flatMap(({ id, source, title, bytes }) =>
        bytes === null ? [] : [{ id, source, title, text: textOf(bytes) }],
      ),
      changes: new Map(
        known.flatMap(({ id, isSummedUp: isForgotten, known: knownWith }) =>
          knownWith === null ? [] : [[id, { known: knownWith, isForgotten }] as const],
        ),
      ),
    };
  });

  const lastSaidInContexts = Effect.fn("Contexts.lastSaid")((id: ThreadId) => Effect.map(lastSaid(id), ({ at }) => at));

  const lost = Effect.fn("Contexts.lost")((sessionId: EngineSessionId, position: number) =>
    ask(store.forgetFrom(sessionId, position)),
  );

  const inheritedInContexts = Effect.fn("Contexts.inherited")((inherited: Inherited) =>
    write(Effect.andThen(sessions.inherit(inherited), store.inherit(inherited))),
  );

  const thread = Effect.fn("Contexts.thread")(function* (id: ThreadId) {
    const { branchId } = yield* revisionOf(id);
    const knowing = yield* lastKnowing(branchId);
    const { sessionId, summary: summedAt, first, message } = knowing;
    const summedUpTo = summedAt === 0 ? 0 : first;
    const parts = sessionId === undefined ? [] : yield* ask(store.shown(sessionId, summedUpTo));
    const items = (yield* readAfter(branchId, message)).filter(({ position }) => !isMissed(knowing, position));
    const { pieces } = piecesOf(items, { untold: [], first, readingOf });
    const summed = items.find(({ position }) => position === summedAt);
    const summary: ReadonlyArray<ContextPart> =
      summed?.content._tag === "Compaction"
        ? [
            {
              place: "summary",
              id: SUMMARY,
              source: LOFT,
              title: "Summary",
              size: wholeSize(summed, "/summary", summed.content.summary),
              state: "here",
              problem: null,
              handover: null,
              toldAt: summed.createdAt,
            },
          ]
        : [];
    return {
      parts: [...parts, ...summary],
      conversation: sharesOf(pieces),
      summedUp: yield* ask(store.countSpoken(branchId, summedUpTo)),
    };
  });

  const follow = (id: ThreadId) =>
    Stream.unwrap(
      Effect.map(stepsOf(id), (steps) =>
        steps.pipe(
          Stream.mapEffect(() => revisionOf(id)),
          Stream.changesWith<ContextRevision>(Equal.equals),
        ),
      ),
    );

  const piecesInContexts: Contexts["Service"]["pieces"] = (id, { withSummedUp }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const steps = yield* stepsOf(id);
        let known:
          | {
              /** What it is of: the branch, the session, and what that knows. */
              readonly of: string;
              readonly last: number;
              readonly untold: ReadonlyArray<PluginNews>;
            }
          | undefined;
        const more = Effect.gen(function* () {
          const { branchId } = yield* revisionOf(id);
          const knowing = yield* lastKnowing(branchId);
          const { sessionId, began, missed, summary, first, message } = knowing;
          const of = [branchId, sessionId, began, missed.length, summary].join(" ");
          const before = known?.of === of ? known : undefined;
          const start = withSummedUp && summary > 0 ? 0 : message;
          const items = yield* readAfter(branchId, before?.last ?? start);
          const { pieces, untold } = piecesOf(
            // What it was only told since is in a part of its own.
            items.filter(({ position }) => position < first || !isMissed(knowing, position)),
            { untold: before?.untold ?? [], first, readingOf },
          );
          known = { of, last: items.at(-1)?.position ?? before?.last ?? start, untold };
          return {
            isAnew: before === undefined,
            pieces: withSummedUp ? pieces : pieces.filter(({ isHere }) => isHere),
          };
        });
        return steps.pipe(
          Stream.mapEffect(() => more),
          Stream.filter(({ isAnew, pieces }) => isAnew || pieces.length > 0),
        );
      }),
    );

  const piece = Effect.fn("Contexts.piece")(function* ({ threadId, position, kind, index }: PieceName) {
    const { branchId } = yield* revisionOf(threadId);
    const [item] = yield* history.itemsAt(branchId, [position]);
    const message = yield* ask(store.messageAt(threadId, branchId, position));
    const news = (yield* history.putAfter(threadId, message?.before ?? position)).filter(
      (put) => put.position < position,
    );
    const files = message === undefined ? [] : yield* attachments.list(message.projectId);
    const read =
      item === undefined
        ? undefined
        : readPiece(item.content, { kind, index }, news, {
            boundary: boundaryOf(message?.id ?? ""),
            paths: pathsOf(files),
            readingOf,
          });
    return read ?? (yield* new NotFound({ entity: "Part", id: `${position}/${kind}/${index}` }));
  });

  const text = Effect.fn("Contexts.text")(function* ({ threadId, place, id }: PartName) {
    const { branchId } = yield* revisionOf(threadId);
    const { sessionId, summary } = yield* lastKnowing(branchId);
    if (place === "summary") {
      const found = summary === 0 ? undefined : yield* history.itemAt(threadId, summary);
      return found?.item.content._tag === "Compaction"
        ? found.item.content.summary
        : yield* new NotFound({ entity: "Part", id });
    }
    const bytes = sessionId === undefined ? undefined : yield* ask(store.text(sessionId, place, id));
    return bytes === undefined ? yield* new NotFound({ entity: "Part", id }) : textOf(bytes);
  });

  return Contexts.of({
    instructed,
    instructions,
    knownInstructions,
    equipped,
    began: beganInContexts,
    beginning,
    told,
    known: knownInContexts,
    lastSaid: lastSaidInContexts,
    lost,
    inherited: inheritedInContexts,
    thread,
    follow,
    pieces: piecesInContexts,
    piece,
    text,
  });
});

export const ContextsLive = Layer.effect(Contexts, Effect.flatMap(makeContextQueries(), makeContexts)).pipe(
  Layer.provide(SessionStoreLive),
);
