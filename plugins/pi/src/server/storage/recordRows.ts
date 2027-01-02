import type {
  ConversationId,
  ConversationQuery,
  ConversationRecord,
  Cursor,
  EntryId,
  EntryQuery,
  EntryRecord,
  SubmissionQuery,
  SubmissionRecord,
  TaskQuery,
  TaskRecord,
} from "@earendil-works/pi-durable";
import type { JsonValue } from "@earendil-works/chord/json";
import { rows } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { brandSeq } from "./brands.ts";
import { ENTRIES, recordOf, RequestInvalid, scanFrom, StoredRecord } from "./reading.ts";
import type { Condition, Reading } from "./reading.ts";
import { parseRecord } from "./records.ts";

type StoredTask = TaskRecord<JsonValue, JsonValue, JsonValue>;

const asEntries = rows(Schema.Struct({ ...StoredRecord.fields, commit_seq: Schema.FiniteFromString }));

/** The conversations, entries, tasks and submissions of one session, as they are read. */
export const makeRecordRows = (sql: SqlClient.SqlClient, session: string, reading: Reading) => {
  const conversation = (id: number) => reading.byId<ConversationRecord>("plugin_pi.conversations", id);

  /**
   * A conversation's history as the forks it runs through, newest first: each conversation with the newest entry of it
   * that is visible.
   */
  const ancestry = Effect.fnUntraced(function* (id: number, newest: number | undefined) {
    const segments: { readonly conversationId: number; readonly upper: number | undefined }[] = [];
    let current = yield* conversation(id);
    if (current === undefined) {
      return yield* new RequestInvalid({ message: `Unknown conversation: ${id}` });
    }
    let upper = newest;
    while (current !== undefined) {
      segments.push({ conversationId: current.id, upper });
      const parent: ConversationRecord["parent"] = current.parent;
      if (parent === undefined) {
        break;
      }
      upper = Math.min(upper ?? Number.MAX_SAFE_INTEGER, parent.at);
      current = yield* conversation(parent.conversationId);
    }
    return segments;
  });

  /** The visible entries of a history: each conversation's rows up to its fork point. */
  const visible = (segments: ReadonlyArray<{ readonly conversationId: number; readonly upper: number | undefined }>) =>
    sql.and([
      sql`session_id = ${session}`,
      sql.or(
        segments.map(({ conversationId, upper }) =>
          upper === undefined
            ? sql`conversation_id = ${conversationId}`
            : sql.and([sql`conversation_id = ${conversationId}`, sql`id <= ${upper}`]),
        ),
      ),
    ]);

  const entryById = Effect.fnUntraced(function* (conversationId: number | undefined, id: number) {
    const scope =
      conversationId === undefined ? sql`session_id = ${session}` : visible(yield* ancestry(conversationId, undefined));
    const [row] = yield* asEntries(sql`
      SELECT ${reading.columns(ENTRIES)}, commit_seq::text FROM plugin_pi.entries WHERE ${scope} AND id = ${id}
    `);
    return row === undefined
      ? undefined
      : { entry: parseRecord<EntryRecord>(recordOf(row)), commitSeq: brandSeq(row.commit_seq) };
  });

  return {
    conversation,
    scanConversations: (query: ConversationQuery, limit: number, cursor: Cursor | undefined) => {
      const conditions: Condition[] = [];
      if (query.ownerConversationId !== undefined) {
        conditions.push(sql`owner_conversation_id = ${query.ownerConversationId}`);
      }
      if (query.ownerTaskId !== undefined) {
        conditions.push(sql`owner_task_id = ${query.ownerTaskId}`);
      }
      const from = scanFrom(query.order, cursor, "ascending");
      return reading.page<ConversationRecord>("plugin_pi.conversations", conditions, limit, from);
    },
    entry: entryById,
    latestHead: (conversationId: ConversationId, atOrBefore: EntryId | undefined) =>
      Effect.flatMap(ancestry(conversationId, atOrBefore), (segments) =>
        reading.one<EntryRecord & { readonly head: EntryId }>(sql`
          SELECT ${reading.columns(ENTRIES)} FROM plugin_pi.entries
          WHERE ${visible(segments)} AND head IS NOT NULL ORDER BY id DESC LIMIT 1
        `),
      ),
    scanEntries: Effect.fnUntraced(function* (query: EntryQuery, limit: number, cursor: Cursor | undefined) {
      const from = scanFrom(query.order, cursor, "descending");
      const segments = yield* ancestry(query.conversationId, query.maxEntryId);
      const oldest = query.minEntryId === undefined ? [] : [sql`id >= ${query.minEntryId}`];
      return yield* reading.page<EntryRecord>(ENTRIES, [visible(segments), ...oldest], limit, from);
    }),
    task: (id: number) => reading.byId<StoredTask>("plugin_pi.tasks", id),
    scanTasks: (query: TaskQuery, limit: number, cursor: Cursor | undefined) => {
      const conditions: Condition[] = [];
      if (query.conversationId !== undefined) {
        conditions.push(sql`conversation_id = ${query.conversationId}`);
      }
      if (query.kind !== undefined) {
        conditions.push(sql`kind = ${query.kind}`);
      }
      if (query.status !== undefined) {
        conditions.push(sql`status = ${query.status}`);
      }
      if (query.abortRequested !== undefined) {
        conditions.push(sql`abort_requested = ${query.abortRequested}`);
      }
      if (query.background !== undefined) {
        conditions.push(sql`background = ${query.background}`);
      }
      return reading.page<StoredTask>("plugin_pi.tasks", conditions, limit, scanFrom(query.order, cursor, "ascending"));
    },
    submission: (id: number) => reading.byId<SubmissionRecord>("plugin_pi.submissions", id),
    scanSubmissions: (query: SubmissionQuery, limit: number, cursor: Cursor | undefined) => {
      const conditions: Condition[] = [];
      if (query.conversationId !== undefined) {
        conditions.push(sql`conversation_id = ${query.conversationId}`);
      }
      if (query.status !== undefined) {
        conditions.push(sql`status = ${query.status}`);
      }
      const from = scanFrom(query.order, cursor, "ascending");
      return reading.page<SubmissionRecord>("plugin_pi.submissions", conditions, limit, from);
    },
    submissionByRequest: (conversationId: ConversationId, requestId: string) =>
      reading.one<SubmissionRecord>(sql`
        SELECT record::text AS record FROM plugin_pi.submissions
        WHERE session_id = ${session} AND conversation_id = ${conversationId} AND request_id = ${requestId}
      `),
  };
};
