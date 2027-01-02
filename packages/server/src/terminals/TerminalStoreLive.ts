import { makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import { RunningProgram, TerminalId } from "@loft/domain/Terminal";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { CallId } from "@loft/domain/CallId";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { StoredTerminal, TerminalStore } from "./TerminalStore.ts";
import type { TerminalChange, AddTerminal } from "./TerminalStore.ts";

const asTerminals = rows(StoredTerminal);
const asChunks = rows(Schema.Struct({ offset: Schema.Finite, bytes: Schema.Uint8Array }));
const asSizes = rows(Schema.Struct({ id: TerminalId, start: Schema.Finite, size: Schema.Finite }));
const asTimes = rows(Schema.Struct({ at: Schema.NullOr(Schema.Finite) }));
const asIds = rows(Schema.Struct({ id: TerminalId }));
const asEnds = rows(Schema.Struct({ end: Schema.Finite }));

/** The columns of what can be changed. */
const COLUMNS = {
  state: "state",
  exitCode: "exit_code",
  keptId: "kept_id",
  cwd: "cwd",
  shell: "shell",
  sealed: "sealed",
} as const satisfies Record<keyof TerminalChange, string>;

/** For so long a server that is gone without a word keeps others from its terminals. */
const HELD_SECONDS = 10;

export const makeTerminalStore = Effect.fn("makeTerminalStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fittingIn = yield* makeFitting();
  const fitting = fittingIn("terminals", StoredTerminal);
  const asRunning = fittingIn("terminals", RunningProgram, "terminalId");

  const statement = (condition: Statement.Fragment) => sql`
      SELECT id::text, environment_id::text AS "environmentId", project_id::text AS "projectId",
        thread_id::text AS "threadId", call_id AS "callId", title, state, exit_code AS "exitCode", cwd, command,
        kept_id AS "keptId", operation, sealed, is_log AS "isLog", shell, reads_input AS "readsInput"
      FROM terminals WHERE ${condition} ORDER BY started_at
    `;
  const until = sql`${databaseNow} + make_interval(secs => ${HELD_SECONDS})`;
  const terminals = (condition: Statement.Fragment) => asTerminals(statement(condition));
  const unlessHeld = sql`
    ON CONFLICT (terminal_id) DO UPDATE SET server = excluded.server, until = excluded.until
    WHERE terminal_followers.server = excluded.server OR terminal_followers.until <= ${databaseNow}
  `;

  const heldBy = (server: string) => sql`EXISTS (
    SELECT 1 FROM terminal_followers WHERE terminal_id = terminals.id AND server = ${server} AND until > ${databaseNow} FOR UPDATE
  )`;

  const all = Effect.all({
    terminals: terminals(sql`true`),
    output: sql`
      SELECT terminal_id::text AS id, start::float8 AS start, length(data)::float8 AS size
      FROM terminal_output ORDER BY terminal_id, start
    `.pipe(asSizes),
  });

  const get: TerminalStore["Service"]["get"] = Effect.fn("TerminalStore.get")((id) =>
    Effect.map(terminals(sql`id = ${uuid(id)}`), ([terminal]) => terminal),
  );

  const unfollowed = fitting(
    statement(sql`
      state = 'running' AND NOT EXISTS (
        SELECT 1 FROM terminal_followers f WHERE f.terminal_id = terminals.id AND f.until > ${databaseNow}
      )
    `),
  );

  const reopen: TerminalStore["Service"]["reopen"] = Effect.fn("TerminalStore.reopen")(function* (id, server) {
    yield* sql`
      WITH reopened AS (
        UPDATE terminals SET state = 'running', exit_code = NULL WHERE id = ${id} RETURNING id
      )
      INSERT INTO terminal_followers (terminal_id, server, until)
      SELECT id, ${server}, ${until} FROM reopened ${unlessHeld}
    `;
  });

  const hold: TerminalStore["Service"]["hold"] = Effect.fn("TerminalStore.hold")(function* (id, server) {
    const held = yield* sql`
      INSERT INTO terminal_followers (terminal_id, server, until)
      SELECT id, ${server}, ${until} FROM terminals WHERE id = ${id} AND state = 'running'
      ${unlessHeld} RETURNING terminal_id
    `;
    return held.length > 0;
  });

  const renew: TerminalStore["Service"]["renew"] = Effect.fn("TerminalStore.renew")(function* (server, only) {
    const held = yield* sql`
      UPDATE terminal_followers SET until = ${until}
      WHERE server = ${server} AND ${only === undefined ? sql`true` : sql`terminal_id = ${only}`}
      RETURNING terminal_id::text AS id
    `.pipe(asIds);
    return held.map(({ id }) => id);
  });

  const letGo: TerminalStore["Service"]["letGo"] = Effect.fn("TerminalStore.letGo")(function* (id, server) {
    yield* sql`DELETE FROM terminal_followers WHERE terminal_id = ${id} AND server = ${server}`;
  });

  const runningIn = Effect.fn("TerminalStore.runningIn")((id: EnvironmentId) =>
    sql`
      SELECT t.id::text AS "terminalId", t.title, CASE
        WHEN h.id IS NOT NULL THEN jsonb_build_object('id', h.id, 'title', h.title)
      END AS thread
      FROM terminals t LEFT JOIN threads h ON h.id = t.thread_id
      WHERE t.state = 'running' AND t.environment_id = ${uuid(id)} ORDER BY t.started_at
    `.pipe(asRunning),
  );

  const ofProject = Effect.fn("TerminalStore.ofProject")((id: ProjectId) => terminals(sql`project_id = ${uuid(id)}`));

  const ofThread = Effect.fn("TerminalStore.ofThread")((id: ThreadId) => terminals(sql`thread_id = ${uuid(id)}`));

  const ofCall = Effect.fn("TerminalStore.ofCall")((id: ThreadId, callId: CallId) =>
    Effect.map(terminals(sql`thread_id = ${uuid(id)} AND call_id = ${callId}`), ([terminal]) => terminal),
  );

  const add = Effect.fn("TerminalStore.add")(function* (terminal: AddTerminal, server: string) {
    const { id, environmentId, projectId, threadId, callId, title, command, cwd, sealed, isLog } = terminal;
    const { shell, readsInput, operation = null } = terminal;
    const added = yield* sql`
      WITH added AS (
        INSERT INTO terminals (
          id, environment_id, project_id, thread_id, call_id, title, command, cwd, sealed, is_log, shell,
          reads_input, started_at, operation
        )
        VALUES (
          ${id}, ${environmentId}, ${projectId}, ${threadId}, ${callId}, ${title}, ${command}, ${cwd}, ${sealed},
          ${isLog}, ${shell}, ${readsInput}, ${yield* now}, ${operation === null ? null : JsonText.of(operation)}::jsonb
        ) ON CONFLICT (thread_id, call_id) DO NOTHING RETURNING id
      )
      INSERT INTO terminal_followers (terminal_id, server, until)
      SELECT id, ${server}, ${until} FROM added RETURNING terminal_id
    `;
    return added.length > 0;
  });

  const claimLaunch: TerminalStore["Service"]["claimLaunch"] = Effect.fn("TerminalStore.claimLaunch")(
    function* (id, server) {
      const claimed = yield* sql`
      UPDATE terminals SET launch_claimed = true
      WHERE id = ${id} AND operation IS NOT NULL AND state = 'running' AND kept_id IS NULL AND NOT launch_claimed AND ${heldBy(server)}
      RETURNING id
    `;
      return claimed.length === 1;
    },
  );

  const updateOperation: TerminalStore["Service"]["updateOperation"] = Effect.fn("TerminalStore.updateOperation")(
    function* (id, server, change) {
      const set =
        "keptId" in change
          ? sql`kept_id = ${change.keptId}`
          : sql`state = ${change.state}, exit_code = ${change.exitCode}, sealed = NULL`;
      const updated = yield* sql`
      UPDATE terminals SET ${set}
      WHERE id = ${id} AND operation IS NOT NULL AND state = 'running' AND ${server === null ? sql`true` : heldBy(server)}
      RETURNING id
    `;
      return updated.length === 1;
    },
  );

  const changeInStore: TerminalStore["Service"]["change"] = Effect.fn("TerminalStore.change")(function* (id, change) {
    const set = Rec.toEntries(COLUMNS).flatMap(([name, column]) =>
      change[name] === undefined ? [] : [sql`${sql(column)} = ${change[name]}`],
    );
    yield* sql`UPDATE terminals SET ${sql.csv(set)} WHERE id = ${id}`;
  });

  const remove: TerminalStore["Service"]["remove"] = Effect.fn("TerminalStore.remove")(function* (id) {
    yield* sql`DELETE FROM terminals WHERE id = ${id}`;
  });

  const forgetGiven = Effect.asVoid(
    sql`UPDATE terminals SET sealed = NULL WHERE state <> 'running' AND sealed IS NOT NULL`,
  );

  const output: TerminalStore["Service"]["output"] = Effect.fn("TerminalStore.output")((id, from) =>
    sql`
      SELECT start::float8 AS "offset", data AS bytes FROM terminal_output
      WHERE terminal_id = ${uuid(id)} AND start >= ${from} ORDER BY start
    `.pipe(asChunks),
  );

  const endOf: TerminalStore["Service"]["endOf"] = Effect.fn("TerminalStore.endOf")((id) =>
    sql`
      SELECT coalesce(max(start + length(data)), 0)::float8 AS "end" FROM terminal_output WHERE terminal_id = ${id}
    `.pipe(
      asEnds,
      Effect.map(([row]) => row?.end ?? 0),
    ),
  );

  const printedAt: TerminalStore["Service"]["printedAt"] = Effect.fn("TerminalStore.printedAt")((id) =>
    sql`
      SELECT CASE WHEN o.start IS NULL THEN ${millisOf(sql, "t.started_at")} ELSE ${millisOf(sql, "o.printed_at")} END AS at
      FROM terminals t LEFT JOIN LATERAL (
        SELECT start, printed_at FROM terminal_output WHERE terminal_id = t.id ORDER BY start DESC LIMIT 1
      ) o ON true
      WHERE t.id = ${id}
    `.pipe(
      asTimes,
      Effect.map(([row]) => row?.at ?? undefined),
    ),
  );

  const append: TerminalStore["Service"]["append"] = Effect.fn("TerminalStore.append")(
    function* (id, chunk, most, server) {
      const end = chunk.offset + chunk.bytes.length;
      // Of one that is larger than all that is kept, the end.
      const bytes = chunk.bytes.subarray(Math.max(0, chunk.bytes.length - most));
      const added = yield* sql`
      INSERT INTO terminal_output (terminal_id, start, data, printed_at)
      SELECT terminal_id, ${end - bytes.length}::bigint, ${bytes}::bytea, ${yield* now}
      FROM terminal_followers WHERE terminal_id = ${id} AND server = ${server}
      ON CONFLICT DO NOTHING RETURNING start
    `;
      if (added.length === 0) {
        return;
      }
      // No transaction for these two: a program may print all the time, and the next one deletes what this one did not.
      yield* sql`
      DELETE FROM terminal_output WHERE terminal_id = ${id} AND start < ${end - most}
    `;
    },
  );

  return TerminalStore.of({
    all,
    get,
    unfollowed,
    reopen,
    hold,
    renew,
    letGo,
    runningIn,
    ofProject,
    ofThread,
    ofCall,
    add,
    claimLaunch,
    updateOperation,
    change: changeInStore,
    remove,
    forgetGiven,
    output,
    endOf,
    printedAt,
    append,
  });
});

export const TerminalStoreLive = Layer.effect(TerminalStore, makeTerminalStore());
