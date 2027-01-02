import { makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
import { inserted } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import type { ConnectionId } from "../../contract/Chat.ts";
import { asTimes } from "./columns.ts";
import { TieId } from "./ties.ts";

export const ReportId = Schema.String.pipe(Schema.brand("ReportId"));
export type ReportId = typeof ReportId.Type;

/** What people have reported in a place. */
export const Report = Schema.Struct({
  id: ReportId,
  /** The place below the message, whose agent hears what becomes of it. */
  tieId: TieId,
  projectId: ProjectId,
  /** That of the project which has it; none for as long as it waits. */
  threadId: Schema.NullOr(ThreadId),
  title: Schema.String,
  /** What the agent of the place knows: that it is worked on, that it waits for the person, or what came of it. */
  state: Schema.Literals(["working", "asks", "over"]),
  tries: Schema.Int,
});
export type Report = typeof Report.Type;

/** Where a message of it stands. */
const Reported = Schema.Struct({ place: Schema.String, messageId: Schema.String });
export type Reported = typeof Reported.Type;
const Part = Schema.Struct({ part: Schema.Int, summary: Schema.String, messages: Schema.NonEmptyArray(Reported) });
/** What one call has handed on. */
export type Part = typeof Part.Type;

export interface NewPart {
  readonly connectionId: ConnectionId;
  readonly channel: string;
  readonly summary: string;
  readonly messages: ReadonlyArray<Reported>;
}

const asIds = rows(Schema.Struct({ id: ReportId }));
const asReports = rows(Report);
const asParts = rows(Part);
const asNews = rows(Schema.Struct({ news: Schema.Int }));
const asMessages = rows(Schema.Struct({ messageId: Schema.String }));
const encodeMessages = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Reported)));

/** Which messages were handed to a project as reports, and what is known there of what came of them. */
export const makeReports = Effect.fn("makeReports")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("reports", Report);
  const where = (condition: Statement.Fragment) => sql`
    SELECT r.id::text, r.tie_id::text AS "tieId", r.project_id::text AS "projectId", r.thread_id::text AS "threadId",
      r.title, r.state, r.tries
    FROM plugin_chat.reports r WHERE ${condition}
  `;

  return {
    add: Effect.fn("Reports.add")(function* ({
      tieId,
      projectId,
      title,
    }: Pick<Report, "tieId" | "projectId" | "title">) {
      const { id } = yield* sql`
        INSERT INTO plugin_chat.reports (tie_id, project_id, title, made_at)
        VALUES (${uuid(tieId)}, ${uuid(projectId)}, ${title}, ${yield* now}) RETURNING id::text
      `.pipe(asIds, inserted);
      return id;
    }),
    /** Nobody else changes it until the transaction ends. */
    lock: (id: ReportId) =>
      Effect.map(asReports(sql`${where(sql`r.id = ${uuid(id)}`)} FOR UPDATE`), ([found]) => found),
    /** The last one that began in a place. */
    ofTie: (id: TieId) =>
      Effect.map(
        asReports(sql`${where(sql`r.tie_id = ${uuid(id)}`)} ORDER BY r.made_at DESC, r.id LIMIT 1`),
        ([found]) => found,
      ),
    ofThread: (id: ThreadId) => Effect.map(asReports(where(sql`r.thread_id = ${uuid(id)}`)), ([found]) => found),
    /** Which of these messages of a channel were handed on already. */
    handed: (id: ConnectionId, channel: string, messages: ReadonlyArray<string>) =>
      Effect.map(
        sql`
          SELECT message_id AS "messageId" FROM plugin_chat.reported
          WHERE connection_id = ${id} AND channel = ${channel} AND message_id = ANY(${messages}::text[])
        `.pipe(asMessages),
        (found) => new Set(found.map(({ messageId }) => messageId)),
      ),
    /** It is to go there now. */
    addPart: Effect.fn("Reports.addPart")(function* (
      id: ReportId,
      { connectionId, channel, summary, messages }: NewPart,
    ) {
      const json = yield* Effect.orDie(encodeMessages(messages));
      yield* sql`
        INSERT INTO plugin_chat.reported (connection_id, channel, message_id, report_id, place, part, summary)
        SELECT ${connectionId}, ${channel}, one."messageId", ${uuid(id)}, one.place, (
          SELECT coalesce(max(part), 0) + 1 FROM plugin_chat.reported WHERE report_id = ${uuid(id)}
        ), ${summary}
        FROM jsonb_to_recordset(${json}::text::jsonb) AS one(place text, "messageId" text)
      `;
      yield* sql`
        UPDATE plugin_chat.reports SET next_at = ${yield* now}, tries = 0, state = 'working' WHERE id = ${uuid(id)}
      `;
    }),
    /** What is to go there next. */
    unsent: (id: ReportId) =>
      Effect.map(
        sql`
          SELECT part, summary, json_agg(json_build_object('place', place, 'messageId', message_id) ORDER BY message_id) AS messages
          FROM plugin_chat.reported WHERE report_id = ${uuid(id)} AND summary IS NOT NULL
          GROUP BY part, summary ORDER BY part LIMIT 1
        `.pipe(asParts),
        ([found]) => found,
      ),
    /** The thread has this part. */
    sent: Effect.fn("Reports.sent")(function* (id: ReportId, part: number, threadId: ThreadId) {
      yield* sql`UPDATE plugin_chat.reported SET summary = NULL WHERE report_id = ${uuid(id)} AND part = ${part}`;
      yield* sql`
        UPDATE plugin_chat.reports SET thread_id = ${uuid(threadId)}, tries = 0, next_at = CASE WHEN EXISTS (
          SELECT 1 FROM plugin_chat.reported WHERE report_id = ${uuid(id)} AND summary IS NOT NULL
        ) THEN next_at END
        WHERE id = ${uuid(id)}
      `;
    }),
    later: Effect.fn("Reports.later")(function* (id: ReportId) {
      yield* sql`
        UPDATE plugin_chat.reports SET tries = tries + 1, next_at = ${yield* now} + interval '1 minute'
        WHERE id = ${uuid(id)}
      `;
    }),
    /** A part that cannot go there. Its messages may be handed on anew, and a report without any is none. */
    drop: Effect.fn("Reports.drop")(function* (id: ReportId, part: number) {
      yield* sql`DELETE FROM plugin_chat.reported WHERE report_id = ${uuid(id)} AND part = ${part}`;
      yield* sql`
        UPDATE plugin_chat.reports SET next_at = NULL WHERE id = ${uuid(id)} AND NOT EXISTS (
          SELECT 1 FROM plugin_chat.reported WHERE report_id = ${uuid(id)} AND summary IS NOT NULL
        )
      `;
      yield* sql`
        DELETE FROM plugin_chat.reports WHERE id = ${uuid(id)} AND thread_id IS NULL AND next_at IS NULL
      `;
    }),
    due: Effect.flatMap(now, (time) => fitting(sql`${where(sql`r.next_at <= ${time}`)} ORDER BY r.next_at, r.id`)),
    nextAt: Effect.flatMap(now, (time) =>
      Effect.map(
        sql`
          SELECT ${millisOf(sql, "next_at")} AS at FROM plugin_chat.reports WHERE next_at > ${time} ORDER BY next_at LIMIT 1
        `.pipe(asTimes),
        ([next]) => next?.at,
      ),
    ),
    /** Those that a thread has, and of which more is to be told. */
    open: fitting(sql`${where(sql`r.state <> 'over' AND r.thread_id IS NOT NULL`)} ORDER BY r.made_at, r.id`),
    /** Answers with the number of the news, unless this was told already. */
    tells: Effect.fn("Reports.tells")(function* (id: ReportId, state: Report["state"]) {
      const [told] = yield* sql`
        UPDATE plugin_chat.reports SET state = ${state}, news = news + 1 WHERE id = ${uuid(id)} AND state <> ${state}
        RETURNING news
      `.pipe(asNews);
      return told?.news;
    }),
  };
});
