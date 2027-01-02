import { millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { Limits } from "@loft/domain/Auth";
import { UsageByModel } from "@loft/domain/Engine";
import { idsOver } from "@loft/domain/grants";
import { ProjectId } from "@loft/domain/Project";
import { DEEPEST } from "@loft/domain/projectTree";
import type { BranchId, ThreadId } from "@loft/domain/Thread";
import { ACCESSES } from "@loft/domain/TurnedOff";
import { ZoneId } from "@loft/domain/Zone";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { makeLines } from "./lines.ts";
import { countingIn, jsonOfMark, MarkColumn } from "./Mark.ts";
import { LastOfThread, ShownTurn, StartedTurn, StoredTurn, TurnPatch, TurnSoFar, TurnStore } from "./TurnStore.ts";
import type { ShownTurn as Shown, TurnKey, TurnNow } from "./TurnStore.ts";

const asTurns = rows(StoredTurn);
const asShown = rows(
  Schema.Struct({
    ...Struct.omit(ShownTurn.fields, ["levels", "heldBy"]),
    /** Of one that goes on. */
    mark: MarkColumn,
    levelChosenAt: Schema.NullOr(Schema.Finite),
    /** Of each in `ceiling`, as they are now; `null` for an access without any. */
    limits: Schema.NullOr(Schema.Array(Schema.Json)),
    /** The project of the thread, below all that it is inside of. */
    line: Schema.NullOr(Schema.Array(Schema.Struct({ id: ProjectId, zoneId: ZoneId }))),
  }),
);
const decodeLimits = Schema.decodeUnknownOption(Limits);
/** How far the agent goes for them. Limits that cannot be read are for nothing. */
const levelsOf = ({ limits, line }: Effect.Success<ReturnType<typeof asShown>>[number]) => {
  const levels = (limits ?? []).flatMap((one) =>
    one === null
      ? []
      : idsOver(
          Option.getOrElse(decodeLimits(one), (): Limits => []),
          line ?? [],
        ),
  );
  return levels.length === 0 ? null : Arr.dedupe(levels);
};
const holdersOf = ({ mark, levelChosenAt }: Effect.Success<ReturnType<typeof asShown>>[number]) => {
  const holders = (countingIn(mark, levelChosenAt ?? undefined) ?? []).flatMap(
    ({ id, level, threadId = null, isLifted = false }) =>
      level === undefined ? [] : [{ id, threadId, level, isLifted }],
  );
  return holders.length === 0 ? null : holders;
};
const asStarted = rows(StartedTurn);
const asLast = rows(LastOfThread);
const asSoFar = rows(TurnSoFar);
const asForPerson = rows(Schema.Struct({ isForPerson: Schema.Boolean }));
const asFirsts = rows(Schema.Struct({ first: Schema.Int }));
const asChanged = rows(Schema.Struct({ first: Schema.Int, size: Schema.Int }));
const encodeTrees = Schema.encodeEffect(Schema.fromJsonString(StartedTurn.fields.trees));
const encodeFiles = Schema.encodeEffect(Schema.fromJsonString(TurnPatch));
const encodeUsage = Schema.encodeEffect(Schema.fromJsonString(UsageByModel));

export const makeTurnStore = Effect.fn("makeTurnStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { lineOf, visible } = makeLines(sql);
  const shownTurns = visible(sql`turns`, sql`o.first_position`);
  const shownItems = visible(sql`items`, sql`o.position`);

  const columns = (state: Statement.Fragment) => sql`
    ordinal, first_position::float8 AS first, ${state} AS state, usage, context,
    ${millisOf(sql, "started_at")} AS "startedAt", ${millisOf(sql, "ended_at")} AS "endedAt"
  `;
  const isIt = ({ branchId, ordinal }: TurnKey) => sql`branch_id = ${branchId} AND ordinal = ${ordinal}`;

  const columnsOf = Effect.fnUntraced(function* ({ state, ceiling, leaves, usage, context }: TurnNow) {
    return {
      state,
      ceiling: yield* jsonOfMark(ceiling),
      leaves: yield* jsonOfMark(leaves),
      usage: yield* Effect.orDie(encodeUsage(usage)),
      context: context ?? null,
    };
  });

  const firsts = (branchId: BranchId, which: Statement.Fragment) =>
    sql`
      WITH RECURSIVE ${lineOf({ branchId })}
      SELECT o.first_position::float8 AS first, CASE WHEN l.upper IS NULL OR o.files_at <= l.upper
        THEN coalesce(length(o.files::text), 0) ELSE 0 END AS size
      FROM ${shownTurns} WHERE ${which}
    `.pipe(asChanged);

  const started = Effect.fn("TurnStore.started")((id: ThreadId) =>
    Effect.map(
      sql`
        SELECT t.branch_id::text AS "branchId", t.ordinal, t.trees FROM branches b
        JOIN turns t ON t.branch_id = b.id
        WHERE b.thread_id = ${uuid(id)} AND b.is_current AND t.state = 'running' AND t.trees IS NOT NULL
      `.pipe(asStarted),
      ([turn]) => turn,
    ),
  );

  const all = sql`
    SELECT branch_id::text AS "branchId", ${columns(sql`state`)}, ceiling, leaves FROM turns ORDER BY branch_id, ordinal
  `.pipe(asTurns);

  const lastInStore = Effect.fn("TurnStore.last")((branchId: BranchId) =>
    Effect.map(
      sql`
        WITH RECURSIVE ${lineOf({ branchId })}
        SELECT o.branch_id::text AS "branchId", o.ordinal, o.state, o.ceiling, o.leaves, o.usage,
          EXISTS (
            SELECT 1 FROM items i WHERE i.branch_id = o.branch_id AND i.position = o.first_position
              AND i.kind = 'Outcome' AND i.head->>'state' = 'silent'
          ) AS "isOfSilence"
        FROM ${shownTurns} ORDER BY o.first_position DESC LIMIT 1
      `.pipe(asSoFar),
      ([last]) => last,
    ),
  );

  const lastOf = Effect.fn("TurnStore.lastOf")((id: ThreadId) =>
    Effect.map(
      sql`
        WITH RECURSIVE ${lineOf({ threadId: id })}
        SELECT o.branch_id::text AS "branchId", o.ordinal, o.state, o.ceiling, o.leaves, l.upper IS NULL AS "isOwn",
          o.first_position::float8 AS first
        FROM ${shownTurns} ORDER BY o.first_position DESC LIMIT 1
      `.pipe(asLast),
      ([last]) => last,
    ),
  );

  const workOf = Effect.fn("TurnStore.workOf")((id: ThreadId) =>
    Effect.map(
      sql`
        WITH RECURSIVE ${lineOf({ threadId: id })}
        SELECT o.first_position::float8 AS first FROM ${shownTurns} WHERE NOT EXISTS (
          SELECT 1 FROM items i WHERE i.branch_id = o.branch_id AND i.position = o.first_position
            AND i.kind IN ('Outcome', 'Report')
        ) ORDER BY o.first_position DESC LIMIT 1
      `.pipe(asFirsts),
      ([last]) => last?.first,
    ),
  );

  const behind = Effect.fn("TurnStore.behind")((branchId: BranchId, before: number, most: number) =>
    firsts(branchId, sql`o.first_position < ${before} ORDER BY o.first_position DESC LIMIT ${most}`),
  );

  const ahead = Effect.fn("TurnStore.ahead")((branchId: BranchId, after: number, most: number) =>
    firsts(branchId, sql`o.first_position > ${after} ORDER BY o.first_position LIMIT ${most}`),
  );

  const shown = Effect.fn("TurnStore.shown")((branchId: BranchId, after: number, before: number) =>
    Effect.flatMap(now, (time) =>
      sql`
        WITH RECURSIVE ${lineOf({ branchId })}, above AS (
          SELECT p.id, p.parent_id, p.zone_id, 0 AS depth FROM branches b JOIN threads t ON t.id = b.thread_id
          JOIN projects p ON p.id = t.project_id WHERE b.id = ${branchId}
          UNION ALL
          SELECT p.id, p.parent_id, p.zone_id, a.depth + 1 FROM projects p JOIN above a ON p.id = a.parent_id
          WHERE a.depth < ${DEEPEST}
        ), shown AS (
          SELECT o.*, l.upper, l.thread_id AS "ofThread", b.thread_id IS DISTINCT FROM l.thread_id AS "isShared",
            b.thread_id::text AS "threadOf"
          FROM ${shownTurns} JOIN branches b ON b.id = o.branch_id
        )
        SELECT "isShared", CASE WHEN upper IS NULL OR files_at <= upper THEN files END AS patch,
        CASE WHEN state = 'running' AND upper IS NULL THEN ceiling END AS mark, (
          SELECT ${millisOf(sql, "t.level_chosen_at")} FROM threads t WHERE t.id = "ofThread"
        ) AS "levelChosenAt", (
          SELECT jsonb_agg(DISTINCT jsonb_build_object('name', party->'name', 'limitsAt', CASE
            WHEN party ? 'person' THEN party->'person'->'limitsAt'
            ELSE jsonb_build_object('page', ${ACCESSES}::text, 'row', party->'id')
          END, 'id', party->'id', 'isLifted', party ? 'isLifted'))
          FROM jsonb_array_elements(ceiling) AS party WHERE NOT party ?| ARRAY['place', 'level', 'isReport']
        ) AS "askedBy", (
          SELECT jsonb_agg(coalesce(party->'person'->'limits', (
            SELECT l.limits FROM limited_tokens l
            WHERE l.id::text = party->>'id' AND (l.expires_at IS NULL OR l.expires_at > ${time})
              AND NOT EXISTS (SELECT 1 FROM turned_off o WHERE o.page = ${ACCESSES} AND o.row = l.id::text)
          ), CASE WHEN EXISTS (
            SELECT 1 FROM api_tokens a WHERE a.id::text = party->>'id' AND (a.expires_at IS NULL OR a.expires_at > ${time})
              AND NOT EXISTS (SELECT 1 FROM turned_off o WHERE o.page = ${ACCESSES} AND o.row = a.id::text)
          ) THEN 'null'::jsonb ELSE '[]'::jsonb END))
          FROM jsonb_array_elements(ceiling) AS party WHERE NOT party ?| ARRAY['place', 'level', 'isReport', 'isLifted']
        ) AS limits, CASE WHEN ceiling IS NOT NULL THEN (
          SELECT jsonb_agg(jsonb_build_object('id', id, 'zoneId', zone_id) ORDER BY depth DESC) FROM above
        ) END AS line, (
          SELECT jsonb_agg(party->'place') FROM jsonb_array_elements(ceiling) AS party
          WHERE party->'place'->>'threadId' = "threadOf"
        ) AS places, (
          SELECT coalesce(max(o.position), ${after})::float8 FROM ${shownItems}
          WHERE o.position > ${after} AND o.position < ${before}
        ) AS "upTo", ${columns(sql`CASE WHEN state = 'running' AND upper IS NOT NULL THEN 'stopped' ELSE state END`)}
        FROM shown WHERE first_position < ${before} AND first_position >= (
          SELECT coalesce(max(first_position), 0) FROM shown WHERE first_position <= ${after}
        ) ORDER BY first_position
      `.pipe(
        asShown,
        Effect.map((found) =>
          found.map((row): Shown => ({
            ...Struct.omit(row, ["limits", "line", "mark", "levelChosenAt"]),
            levels: levelsOf(row),
            heldBy: holdersOf(row),
          })),
        ),
      ),
    ),
  );

  const add: TurnStore["Service"]["add"] = Effect.fn("TurnStore.add")(function* ({
    branchId,
    ordinal,
    first,
    sessionId,
    ...turn
  }) {
    const time = yield* now;
    const { state, ceiling, leaves, usage, context } = yield* columnsOf(turn);
    yield* sql`
      INSERT INTO turns (
        branch_id, ordinal, first_position, session_id, state, ceiling, leaves, usage, context, trees, started_at, ended_at
      ) VALUES (
        ${branchId}, ${ordinal}, ${first}, ${sessionId}, ${state}, ${ceiling}::text::jsonb, ${leaves}::text::jsonb,
        ${usage}::text::jsonb, ${context}::integer,
        ${turn.trees === undefined ? null : yield* Effect.orDie(encodeTrees(turn.trees))}::text::jsonb,
        ${time}, CASE WHEN ${state}::text <> 'running' THEN ${time} END
      )
    `;
  });

  const change = Effect.fn("TurnStore.change")(function* (
    { branchId, ordinal, ...turn }: TurnKey & TurnNow,
    hasEnded: boolean,
  ) {
    const { state, ceiling, leaves, usage, context } = yield* columnsOf(turn);
    yield* sql`
      UPDATE turns SET state = ${state}, ceiling = ${ceiling}::text::jsonb, leaves = ${leaves}::text::jsonb,
        usage = ${usage}::text::jsonb, context = coalesce(${context}::integer, context),
        files = coalesce(${turn.patch === undefined ? null : yield* Effect.orDie(encodeFiles(turn.patch.value))}::text::jsonb, files),
        files_at = coalesce(${turn.patch?.at ?? null}::bigint, files_at),
        ended_at = CASE WHEN ${hasEnded}::boolean THEN ${yield* now}
          WHEN ${state}::text <> 'running' THEN ended_at END
      WHERE ${isIt({ branchId, ordinal })}
    `;
  });

  const endForPerson = Effect.fn("TurnStore.endForPerson")(function* (id: ThreadId) {
    yield* sql`
      WITH RECURSIVE ${lineOf({ threadId: id })}, last AS (
        SELECT o.branch_id, o.ordinal FROM ${shownTurns} ORDER BY o.first_position DESC LIMIT 1
      )
      UPDATE turns t SET is_for_person = true FROM last
      WHERE t.branch_id = last.branch_id AND t.ordinal = last.ordinal AND NOT t.is_for_person
    `;
  });

  const isForPerson = Effect.fn("TurnStore.isForPerson")((id: ThreadId) =>
    Effect.map(
      sql`
        WITH RECURSIVE ${lineOf({ threadId: id })}
        SELECT o.is_for_person AS "isForPerson" FROM ${shownTurns} ORDER BY o.first_position DESC LIMIT 1
      `.pipe(asForPerson),
      ([last]) => last?.isForPerson === true,
    ),
  );

  const giveUp = Effect.fn("TurnStore.giveUp")(function* (branchId: BranchId) {
    yield* sql`
      UPDATE turns SET state = 'failed', ended_at = ${yield* now} WHERE branch_id = ${branchId} AND state = 'running'
    `;
  });

  return TurnStore.of({
    started,
    all,
    last: lastInStore,
    lastOf,
    workOf,
    behind,
    ahead,
    shown,
    add,
    change,
    endForPerson,
    isForPerson,
    giveUp,
  });
});

export const TurnStoreLive = Layer.effect(TurnStore, makeTurnStore());
