import { EngineSessionId } from "@loft/domain/Engine";
import { rows } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import * as Thread from "@loft/domain/Thread";
import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { History } from "../../../src/history/History.ts";

// Threads as the tables have them, that no agent runs: only what a test does is written there.

const Row = Schema.Record(Schema.String, Schema.Json);
export type Row = typeof Row.Type;
const asRows = rows(Schema.Struct({ row: Row }));
const asIds = rows(Schema.Struct({ id: Schema.String }));
const isRow = Schema.is(Row);
const encodeMessage = Schema.encodeEffect(Schema.fromJsonString(Thread.MessageItem));

export interface Written {
  readonly id: Thread.ThreadId;
  readonly projectId: ProjectId;
}

const PAST = "2020-01-01T00:00:00Z";
const FUTURE = "2100-01-01T00:00:00Z";

/** A message that waits in a thread's inbox. */
export const send = Effect.fnUntraced(function* (id: Thread.ThreadId, text: string) {
  const sql = yield* SqlClient.SqlClient;
  const message = yield* encodeMessage({ _tag: "User", text });
  const [row] = yield* sql`
    INSERT INTO thread_inbox (thread_id, message, created_at) VALUES (${id}, ${message}::text::jsonb, ${yield* now}) RETURNING id::text
  `.pipe(asIds, query);
  return row?.id ?? "";
});

/** The session of an engine that is not there any more, in what the thread shows. */
export const sessionOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  const branch = yield* (yield* History).branch(id);
  const [found] = yield* sql`SELECT id::text FROM engine_sessions WHERE branch_id = ${branch}`.pipe(asIds, query);
  const [made] =
    found === undefined
      ? yield* sql`
          INSERT INTO engine_sessions (thread_id, branch_id, engine, seen, created_at) VALUES (${id}, ${branch}, 'gone', 0, ${yield* now})
          RETURNING id::text
        `.pipe(asIds, query)
      : [found];
  return EngineSessionId.make(made?.id ?? "");
});

/** Its first message has position 1, and the answer position 2. Whatever a write could take away is there. */
export const written = Effect.gen(function* () {
  const time = yield* now;
  const sql = yield* SqlClient.SqlClient;
  const history = yield* History;
  const [project] =
    yield* sql`INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id::text`.pipe(
      asIds,
      query,
    );
  const [thread] = yield* sql`
    INSERT INTO threads (project_id, title, model, engine, created_at, updated_at) VALUES (${project?.id ?? ""}, 'Old', 'demo/echo', 'pi', ${time}, ${time})
    RETURNING id::text
  `.pipe(asIds, query);
  const id = Thread.ThreadId.make(thread?.id ?? "");
  yield* history.begin(id);
  const messageId = yield* send(id, "one");
  yield* history.record(yield* sessionOf(id), [
    { _tag: "Taken", messageId, nativeId: "asked" },
    {
      _tag: "Item",
      nativeId: "said",
      content: { _tag: "Assistant", text: "One.", thinking: "", toolCalls: [], error: null },
    },
    { _tag: "Ended", state: "done" },
  ]);
  yield* sql`
    UPDATE threads SET state = 'failed', updated_at = ${PAST}::timestamptz, closed_at = ${PAST}::timestamptz,
      resume_at = ${FUTURE}::timestamptz, handover = 'other/way', handover_options = '{"length": 1}'
    WHERE id = ${id}
  `;
  const [placed] = yield* sql`
    UPDATE projects SET touched_at = ${PAST}::timestamptz, snoozed_until = ${FUTURE}::timestamptz, settled = true
    WHERE id = ${project?.id ?? ""} RETURNING id::text
  `.pipe(asIds, query);
  return { id, projectId: ProjectId.make(placed?.id ?? "") } satisfies Written;
});

const rowsOf = (table: string, column: string, value: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const found = yield* sql`
      SELECT to_jsonb(o) AS row FROM ${sql(table)} o WHERE ${sql(column)}::text = ${value} ORDER BY o.created_at, o.id
    `.pipe(asRows, query);
    return found.map(({ row }) => row);
  });

/** Times and numbers of a sequence are told by what they are, as nobody knows them before. */
const shown = (column: string, value: Schema.Json, old: Schema.Json | undefined): Schema.Json =>
  value === null
    ? null
    : column.endsWith("_at")
      ? "a time"
      : column === "seq" && Number(value) > Number(old)
        ? "a later number"
        : value;
/** Those columns that are not as they were, with what is in them now. */
const changes = (before: Row, after: Row): Row =>
  Object.fromEntries(
    Object.entries(after).flatMap(([column, value]) =>
      Equal.equals(before[column], value) ? [] : [[column, shown(column, value, before[column])]],
    ),
  );

/** The same of each row that was there before, but for those that are as they were. */
const changed = (was: ReadonlyArray<Row>, is: ReadonlyArray<Row>): ReadonlyArray<Row> =>
  was.flatMap((old) => {
    const row = is.find((one) => one["id"] === old["id"]);
    if (row === undefined) {
      return [{ isGone: true }];
    }
    const found = changes(old, row);
    return Object.keys(found).length === 0 ? [] : [found];
  });

/** What an effect writes of a thread, of its project, and of the messages that wait there. */
export const writes = Effect.fnUntraced(function* <A, E, R>(
  { id, projectId }: Written,
  effect: Effect.Effect<A, E, R>,
) {
  const all = Effect.all({
    thread: rowsOf("threads", "id", id),
    project: rowsOf("projects", "id", projectId),
    inbox: rowsOf("thread_inbox", "thread_id", id),
  });
  const before = yield* all;
  yield* effect;
  const after = yield* all;
  return {
    thread: changed(before.thread, after.thread)[0] ?? {},
    project: changed(before.project, after.project)[0] ?? {},
    inbox: changed(before.inbox, after.inbox),
    added: after.inbox
      .filter((row) => !before.inbox.some((one) => one["id"] === row["id"]))
      .map(({ message, key, held }) => ({
        message: isRow(message) ? (message["_tag"] ?? null) : null,
        key: key ?? null,
        held: held ?? null,
      })),
  };
});
