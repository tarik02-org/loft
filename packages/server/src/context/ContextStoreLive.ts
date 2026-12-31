import type { EngineSessionId } from "@loft/domain/Engine";
import { MESSAGE_KINDS } from "@loft/domain/Thread";
import { partOf } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
import { ContextPart, PartHandover, PartSource } from "@loft/domain/ThreadContext";
import type { PartPlace } from "@loft/domain/ThreadContext";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { makeLines } from "../history/lines.ts";
import { storeContents } from "../history/store.ts";
import type { Tools } from "./Contexts.ts";
import { ContextStore, KnownPart, Mark, MarkKind, MessageAt, StoredPart } from "./ContextStore.ts";
import type { LeftOut, Part } from "./part.ts";

const encodeSource = Schema.encodeSync(Schema.fromJsonString(PartSource));
const encodeDetails = Schema.encodeSync(Schema.fromJsonString(PartHandover));
/**
 * What is known with a part stands where others have how they were handed over, and is read as that by older versions.
 * Beside it, `was` is the same as before its text was told, which the agent may never have got, and `at` where it was told.
 */
const CHANGES = "changes";
const asStored = rows(StoredPart);
const asShown = rows(ContextPart);
const asTexts = rows(Schema.Struct({ bytes: Schema.Uint8Array }));
const asPositions = rows(Schema.Struct({ position: Schema.Int }));
const asMarks = rows(Mark);
const asTimes = rows(Schema.Struct({ at: Schema.Finite }));
const asCounts = rows(Schema.Struct({ count: Schema.Int }));
const asMessages = rows(MessageAt);

const detailsOf = ({ known, handover }: Pick<Part, "handover" | "known">): string | null => {
  const details = known === undefined ? handover : { way: CHANGES, details: known };
  return details === undefined ? null : encodeDetails(details);
};

export const makeContextStore = Effect.fn("makeContextStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { lineOf, visible } = makeLines(sql);
  const fitting = (yield* makeFitting)("session_parts", KnownPart);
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

  return ContextStore.of({
    all: sql`
      SELECT p.session_id::text AS "sessionId", p.place, p.id, p.source, p.title, coalesce(c.size, 0) AS size, p.problem,
        ${handover} AS handover, p.is_deferred AS "isDeferred", p.position::float8 AS position,
        ${millisOf(sql, "p.told_at")} AS "toldAt"
      FROM session_parts p LEFT JOIN contents c ON c.hash = p.hash WHERE ${isSaid} ORDER BY p.session_id, p.place, p.ordinal, p.id
    `.pipe(asStored),
    replace: Effect.fn("ContextStore.replace")(function* (sessionId, place, parts) {
      yield* sql`
        DELETE FROM session_parts
        WHERE session_id = ${sessionId} AND place = ${place} AND NOT id = ANY(${parts.map(({ id }) => id)}::text[])
      `;
      yield* write(sessionId, place, parts);
    }, partOf(sql.withTransaction)),
    add: Effect.fn("ContextStore.add")(write, partOf(sql.withTransaction)),
    tell: Effect.fn("ContextStore.tell")(function* (sessionId, { told, leftOut, gone }) {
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
    text: (sessionId, place, id) =>
      Effect.map(
        sql`
          SELECT c.bytes FROM session_parts p JOIN contents c ON c.hash = p.hash
          WHERE p.session_id = ${sessionId} AND p.place = ${place} AND p.id = ${id}
        `.pipe(asTexts),
        ([part]) => part?.bytes,
      ),
    toldFrom: (sessionId, position) =>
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
    lastSaid: (id) =>
      sql`
        SELECT ${millisOf(sql, "i.created_at")} AS at FROM branches b JOIN items i ON i.branch_id = b.id
        WHERE b.thread_id = ${uuid(id)} AND i.session_id IS NOT NULL ORDER BY i.position DESC LIMIT 1
      `.pipe(
        asTimes,
        Effect.map(([last]) => last?.at),
      ),
    forgetFrom: Effect.fn("ContextStore.forgetFrom")(function* (sessionId, position) {
      yield* sql`
        DELETE FROM session_parts WHERE session_id = ${sessionId} AND place = 'message' AND position >= ${position}
          AND (details IS NULL OR (hash IS NOT NULL AND details->>'was' IS NULL))
      `;
      yield* sql`
        UPDATE session_parts SET details = details->'was', hash = NULL, position = (details->'was'->>'at')::bigint
        WHERE session_id = ${sessionId} AND place = 'message' AND position >= ${position} AND hash IS NOT NULL
      `;
    }, partOf(sql.withTransaction)),
    inherit: Effect.fn("ContextStore.inherit")(function* ({ to, from, position }) {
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
    shown: (sessionId, summedUpTo) =>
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

    lastPosition: (id) =>
      Effect.map(
        asPositions(sql`SELECT last_position::float8 AS position FROM threads WHERE id = ${uuid(id)}`),
        ([found]) => found?.position,
      ),
    marks: (branchId, after) =>
      sql`
        WITH RECURSIVE ${lineOf({ branchId })}
        SELECT o.kind, o.position::float8 AS position, (o.head->>'keepsFrom')::float8 AS "keepsFrom"
        FROM ${shownItems}
        WHERE o.kind = ANY(${MarkKind.literals}::text[]) AND o.position > ${after}
        ORDER BY o.position DESC
      `.pipe(asMarks),
    countSpoken: (branchId, before) =>
      Effect.map(
        sql`
          WITH RECURSIVE ${lineOf({ branchId })}
          SELECT count(*)::integer AS count FROM ${shownItems}
          WHERE o.kind IN ('User', 'Assistant') AND o.position < ${before}
        `.pipe(asCounts),
        ([spoken]) => spoken?.count ?? 0,
      ),
    messageAt: (id, branchId, position) =>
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
  });
});

export const ContextStoreLive = Layer.effect(ContextStore, makeContextStore());
