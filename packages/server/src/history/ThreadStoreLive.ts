import { inserted } from "@loft/database/statements";
import { makeFitting, millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { databaseNow, now, timeOf } from "@loft/database/time";
import { UsageByModel } from "@loft/domain/Engine";
import { partsOf } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import { ThreadSettings } from "@loft/domain/Settings";
import { ThreadId, OlderInProject, PendingFailover } from "@loft/domain/Thread";
import { addUsed } from "@loft/domain/Usage";
import { namedIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { outcomeKey } from "./ThreadInbox.ts";
import {
  KeptInstead,
  KeptOfThread,
  QueuedThread,
  ThreadChoice,
  ThreadSetup,
  ThreadStore,
  WorkOfThread,
} from "./ThreadStore.ts";
import { setupColumn } from "./setupColumn.ts";
import { metaOf, shownOf, ThreadMetaRow, ThreadRow } from "./shownThread.ts";
import { isThere, isThreadThere } from "./thatAreThere.ts";

const asMeta = rows(ThreadMetaRow);
const asThreads = rows(ThreadRow);
const asKept = rows(KeptOfThread);
const asSetups = rows(ThreadSetup);
const asChoices = rows(
  Schema.Struct({
    ...ThreadChoice.fields,
    insteadOf: Schema.NullOr(KeptInstead),
  }),
);
const encodeInstead = Schema.encodeEffect(Schema.fromJsonString(KeptInstead));
const asOlder = rows(OlderInProject);
const asIds = rows(Schema.Struct({ id: ThreadId }));
const asStanding = rows(Schema.Struct({ id: ThreadId, is: Schema.Literals(["working", "resting", "stopped"]) }));
const asWoken = rows(Schema.Struct({ projectId: Schema.NullOr(ProjectId) }));
const asProjects = rows(Schema.Struct({ id: ProjectId }));
const asTitles = rows(Schema.Struct({ title: Schema.String }));
const asLast = rows(Schema.Struct({ last: Schema.Int }));
const asUsed = rows(Schema.Struct({ used: UsageByModel, projectId: ProjectId }));
const asTimes = rows(Schema.Struct({ at: Schema.NullOr(Schema.Finite) }));
const encodeSettings = Schema.encodeEffect(Schema.fromJsonString(ThreadSettings));
const encodeOptions = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));
const encodeUsed = Schema.encodeEffect(Schema.fromJsonString(UsageByModel));
const encodePending = Schema.encodeEffect(Schema.fromJsonString(PendingFailover));

const asWork = rows(Schema.Struct({ ...WorkOfThread.fields, pendingFailover: Schema.NullOr(PendingFailover) }));
const asCounts = rows(Schema.Struct({ atWork: Schema.Int, queued: Schema.Int }));
const asLeft = rows(
  Schema.Struct({ id: ThreadId, epoch: Schema.String, newest: Schema.String, isUnfinished: Schema.Boolean }),
);

const idsOf = (found: ReadonlyArray<{ readonly id: ThreadId }>) => found.map(({ id }) => id);

export const makeThreadStore = Effect.fn("makeThreadStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const makeFits = yield* makeFitting;
  const fitting = makeFits("threads", ThreadRow);
  const fittingQueued = makeFits("threads", QueuedThread);

  // `level` may be what an agent holds it to: see the migration `0048_Agents`.
  const ownLevel = sql`CASE WHEN held_level IS NOT NULL AND level = held_level THEN own_level ELSE level END`;

  const metaColumns = sql`
    o.id::text, o.project_id::text AS "projectId", o.title, o.model, o.engine, o.effort, o.speed, o.context, o.cache,
    CASE WHEN o.setup IS NOT NULL THEN json_build_object('id', o.profile_id, 'name', o.setup->'profile') END AS profile,
    o.instead_of AS "insteadOf", o.pending_failover AS "pendingFailover", o.state, o.result, o.unread, o.is_quiet AS "isQuiet",
    CASE WHEN o.parent_id IS NOT NULL
      THEN json_build_object('threadId', o.parent_id, 'callId', o.parent_call_id) END AS parent,
    CASE WHEN o.started_by IS NOT NULL THEN json_build_object(
      'threadId', o.started_by, 'callId', o.started_call_id, 'isAwaited', o.is_awaited
    ) END AS "startedBy",
    ${millisOf(sql, "o.resume_at")} AS "resumesAt", ${millisOf(sql, "o.wakes_at")} AS "wakesAt",
    o.wakes_count AS "wakesCount", ${millisOf(sql, "o.queued_at")} AS "queuedAt", o.settings,
    ${millisOf(sql, "o.settings_until")} AS "settingsUntil", ${ownLevel} AS level,
    (
      SELECT json_build_object(
        'id', a.id, 'name', CASE WHEN o.parent_id IS NULL THEN a.name ELSE coalesce(o.agent_name, a.name) END, 'level', a.settings->'level', 'isRemoved', a.removed_at IS NOT NULL
      ) FROM agents a WHERE a.id = o.agent_id
    ) AS agent,
    ${millisOf(sql, "o.level_chosen_at")} AS "levelChosenAt",
    ${millisOf(sql, "o.closed_at")} AS "closedAt", ${millisOf(sql, "o.reopened_at")} AS "reopenedAt",
    o.is_kept_open AS "isKeptOpen",
    ${millisOf(sql, "o.created_at")} AS "createdAt", ${millisOf(sql, "o.updated_at")} AS "updatedAt"
  `;

  const statement = (condition: Statement.Fragment) => sql`
    SELECT ${metaColumns},
      (
        SELECT json_build_object('threadId', p.thread_id, 'position', b.forked_at)
        FROM branches b JOIN branches p ON p.id = b.parent_id
        WHERE b.thread_id = o.id AND p.thread_id <> o.id AND o.parent_id IS NULL
      ) AS "forkedFrom",
      (
        SELECT count(*)::integer FROM thread_inbox i WHERE i.thread_id = o.id AND i.held AND i.delivered_at IS NULL
      ) AS held,
      (
        SELECT json_agg(json_strip_nulls(json_build_object(
          'callId', c.call_id, 'tool', c.tool, 'needsPerson', CASE WHEN c.needs_person THEN true END
        )) ORDER BY c.n)
        FROM left_calls c WHERE c.thread_id = o.id AND c.outcome IS NULL
      ) AS "leftCalls",
      (
        SELECT json_agg(json_build_object('callId', c.call_id, 'state', c.outcome::jsonb->>'state') ORDER BY c.n)
        FROM left_calls c WHERE c.thread_id = o.id AND c.outcome IS NOT NULL AND EXISTS (
          SELECT 1 FROM thread_inbox i
          WHERE i.thread_id = o.id AND i.key = ${outcomeKey("")}::text || c.call_id AND i.position IS NULL
        )
      ) AS "endedCalls",
      (
        SELECT json_agg(json_build_object('ref', a.ref, 'isHere', a.is_here, 'by', a.by) ORDER BY a.ref)
        FROM thread_equipment a WHERE a.thread_id = o.id
      ) AS equipment,
      (
        SELECT json_build_object(
          'model', s.model, 'state', s.state, 'turnFor', s.turn_for, 'since', ${millisOf(sql, "s.since")}
        )
        FROM turn_slots s WHERE s.thread_id = o.id AND o.state = 'running'
      ) AS slot
    FROM threads o WHERE (${condition}) AND ${isThere(sql, sql`o.project_id`)} ORDER BY o.created_at, o.id
  `;
  const strict = (condition: Statement.Fragment) =>
    Effect.map(asThreads(statement(condition)), (found) => found.map(shownOf));
  const listed = (condition: Statement.Fragment) =>
    Effect.map(fitting(statement(condition)), (found) => found.map(shownOf));

  const atHand = (since: number) => {
    const isNew = (column: Statement.Fragment) => sql`${column} > ${timeOf(since)}`;
    return sql`
      WITH RECURSIVE hand AS (
        SELECT t.id, t.parent_id FROM threads t
        WHERE t.state = 'running' OR t.unread OR t.resume_at IS NOT NULL OR t.wakes_at IS NOT NULL
          OR t.is_kept_open OR t.queued_at IS NOT NULL
          OR EXISTS (SELECT 1 FROM requests r WHERE r.thread_id = t.id AND r.answer IS NULL)
          OR EXISTS (SELECT 1 FROM left_calls c WHERE c.thread_id = t.id AND c.outcome IS NULL)
          OR (t.parent_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM projects p WHERE p.id = t.project_id AND p.settled IS TRUE
              AND p.pin IS NULL AND p.snoozed_until IS NULL
              AND (p.parent_id IS NULL OR t.started_by IS NOT NULL OR (
                SELECT count(*) FROM threads pt WHERE pt.project_id = p.parent_id AND pt.parent_id IS NULL
              ) <> 1)
              AND NOT EXISTS (
                SELECT 1 FROM projects c
                WHERE c.parent_id = p.id AND c.deleted_at IS NULL AND c.settled IS DISTINCT FROM true
              )
          ) AND (${isNew(sql`t.updated_at`)} OR (t.closed_at IS NULL AND EXISTS (
            SELECT 1 FROM projects p WHERE p.id = t.project_id AND (
              p.pin IS NOT NULL OR p.snoozed_until IS NOT NULL OR ${isNew(sql`p.touched_at`)} OR EXISTS (
                SELECT 1 FROM threads b WHERE b.project_id = p.id AND ${isNew(sql`b.updated_at`)}
              )
            )
          ))))
        UNION SELECT w.id, w.parent_id FROM threads w JOIN hand ON w.id = hand.parent_id
      ) SELECT id FROM hand
    `;
  };
  const isUnfinished = sql`(o.queued_at IS NULL AND (o.state = 'running' OR EXISTS (
    SELECT 1 FROM thread_inbox i WHERE i.thread_id = o.id AND i.delivered_at IS NULL AND NOT i.held AND NOT i.throttled
  )))`;

  const columnsOf = ({ model, engine, effort, speed = "normal", context, cache, profileId, setup }: ThreadChoice) =>
    Effect.map(
      setupColumn(sql, setup),
      (json) =>
        sql`${model}, ${engine}, ${effort}, ${speed}, ${context}::integer, ${cache}::integer, ${profileId}::uuid, ${json}`,
    );

  const choose = Effect.fn("ThreadStore.choose")(function* (
    id: ThreadId,
    { model, engine, effort, speed = "normal", context, cache, profileId, setup }: ThreadChoice,
    insteadOf: KeptInstead | null,
  ) {
    const json = insteadOf === null ? null : yield* Effect.orDie(encodeInstead(insteadOf));
    yield* sql`
      UPDATE threads SET model = ${model}, engine = ${engine}, effort = ${effort}, speed = ${speed}, context = ${context}, cache = ${cache},
        profile_id = ${profileId}, setup = ${yield* setupColumn(sql, setup)}, instead_of = ${json}::text::jsonb,
        handover = NULL, handover_options = NULL,
        -- The limit is of the model that it had.
        resume_at = CASE WHEN model = ${model} THEN resume_at END
      WHERE id = ${uuid(id)}
    `;
  });

  return ThreadStore.of({
    all: Effect.all({
      shown: strict(sql`true`),
      kept: sql`
        SELECT id::text, setup, handover, handover_options AS "handoverOptions", last_position::float8 AS "lastPosition",
          side_used AS "sideUsed"
        FROM threads ORDER BY created_at, id
      `.pipe(asKept),
    }),
    list: listed(sql`true`),
    some: (ids) => listed(sql`o.id = ANY(${uuids(ids)}::text[]::uuid[])`),
    atHand: (since) => listed(sql`o.id IN (${atHand(since)})`),
    older: (since) =>
      sql`
        SELECT o.project_id::text AS "projectId", count(*)::integer AS count,
          ${millisOf(sql, sql`max(o.updated_at)`)} AS "lastAt",
          (array_agg(o.id::text ORDER BY o.created_at, o.id) FILTER (WHERE o.closed_at IS NULL))[1] AS "leadsTo"
        FROM threads o WHERE o.parent_id IS NULL AND ${isThere(sql, sql`o.project_id`)}
        GROUP BY o.project_id HAVING bool_or(o.id NOT IN (${atHand(since)}))
      `.pipe(asOlder),
    ofProject: (id) =>
      Effect.map(
        asIds(
          sql`SELECT id::text FROM threads WHERE project_id = ${uuid(id)} AND parent_id IS NULL AND ${isThere(sql, sql`project_id`)}`,
        ),
        idsOf,
      ),
    around: (id) =>
      Effect.map(
        asIds(sql`
          WITH RECURSIVE down AS (
            SELECT id FROM threads WHERE id = ${uuid(id)}
            UNION SELECT w.id FROM threads w JOIN down ON w.parent_id = down.id
          ), up AS (
            SELECT id, parent_id, started_by FROM threads WHERE id = ${uuid(id)}
            UNION SELECT w.id, w.parent_id, w.started_by FROM threads w JOIN up ON w.id IN (up.parent_id, up.started_by)
          ), forks AS (
            SELECT b.thread_id AS fork, p.thread_id AS origin FROM branches b JOIN branches p ON p.id = b.parent_id
            WHERE b.thread_id <> p.thread_id AND ${uuid(id)} IN (b.thread_id, p.thread_id)
          )
          SELECT id::text FROM (
            SELECT id FROM down UNION SELECT id FROM up UNION SELECT fork FROM forks UNION SELECT origin FROM forks
            UNION SELECT id FROM threads WHERE started_by IN (SELECT id FROM down)
          ) AS near WHERE id <> ${uuid(id)} AND ${isThreadThere(sql, sql`near.id`)}
        `),
        idsOf,
      ),
    get: (id) => Effect.map(strict(sql`o.id = ${uuid(id)}`), ([thread]) => thread),
    meta: (id) =>
      Effect.map(
        asMeta(sql`
          SELECT ${metaColumns}
          FROM threads o JOIN projects p ON p.id = o.project_id
          WHERE o.id = ${uuid(id)} AND p.deleted_at IS NULL
        `),
        ([thread]) => (thread === undefined ? undefined : metaOf(thread)),
      ),
    children: (id) => listed(sql`o.parent_id = ${uuid(id)}`),
    childOf: (id, callId) =>
      Effect.map(strict(sql`o.parent_id = ${uuid(id)} AND o.parent_call_id = ${callId}`), ([thread]) => thread),
    startedBy: (id) => strict(sql`o.started_by = ${uuid(id)}`),
    countStarted: Effect.fn("ThreadStore.countStarted")(function* (id, except) {
      const [counts] = yield* sql`
        WITH RECURSIVE work (id, root) AS (
          SELECT t.id, t.id FROM threads t
          WHERE t.started_by = ${uuid(id)} AND t.id IS DISTINCT FROM ${uuid(except ?? null)}::uuid
            AND ${isThere(sql, sql`t.project_id`)}
          UNION ALL SELECT c.id, work.root FROM work JOIN threads c ON c.parent_id = work.id
        )
        SELECT count(DISTINCT work.root) FILTER (WHERE t.state = 'running')::integer AS "atWork",
          count(*) FILTER (WHERE t.queued_at IS NOT NULL)::integer AS queued
        FROM work JOIN threads t ON t.id = work.id
      `.pipe(asCounts);
      return counts ?? { atWork: 0, queued: 0 };
    }),
    queued: fittingQueued(sql`
      SELECT t.id::text, t.project_id::text AS "projectId", t.started_by::text AS "askedBy", t.started_call_id AS "callId",
        t.queued_for AS "by"
      FROM threads t WHERE t.queued_at IS NOT NULL AND ${isThere(sql, sql`t.project_id`)} ORDER BY t.queued_at, t.id
    `),
    queue: Effect.fn("ThreadStore.queue")(function* (id, by) {
      yield* sql`
        UPDATE threads SET result = NULL, state = 'idle', queued_at = ${yield* now}, queued_for = ${by} WHERE id = ${uuid(id)}
      `;
    }),
    leaveQueue: Effect.fn("ThreadStore.leaveQueue")(function* (id, state) {
      const left = yield* sql`
        UPDATE threads SET state = ${state}, queued_at = NULL, queued_for = NULL, updated_at = ${yield* now}
        WHERE id = ${uuid(id)} AND queued_at IS NOT NULL RETURNING id
      `;
      return left.length > 0;
    }),
    projectsOf: (ids) =>
      sql`SELECT DISTINCT project_id::text AS id FROM threads WHERE id = ANY(${uuids(ids)}::text[]::uuid[])`.pipe(
        asProjects,
        Effect.map((found) => found.map(({ id }) => id)),
      ),
    titles: (id) =>
      sql`SELECT title FROM threads WHERE project_id = ${id}`.pipe(
        asTitles,
        Effect.map((found) => found.map(({ title }) => title)),
      ),
    setup: (id) =>
      sql`SELECT setup, handover, handover_options AS "handoverOptions" FROM threads WHERE id = ${uuid(id)}`.pipe(
        asSetups,
        Effect.map(([setup]) => setup),
      ),
    unfinished: Effect.map(
      asIds(sql`SELECT o.id::text FROM threads o WHERE ${isUnfinished} AND ${isThere(sql, sql`o.project_id`)}`),
      idsOf,
    ),
    workOf: Effect.fn("ThreadStore.workOf")(function* (id) {
      const [found] = yield* sql`
        SELECT ${isUnfinished} AS "isUnfinished",
          o.state = 'running' AND o.resume_at IS NULL AND o.wakes_at IS NULL AS "isShown",
          o.instead_of IS NOT NULL AS "standsIn", o.model, o.pending_failover AS "pendingFailover",
          EXISTS (
            SELECT 1 FROM turns t JOIN branches b ON b.id = t.branch_id WHERE b.thread_id = o.id AND t.state = 'done'
          ) AS "hasAnswered",
          o.parent_id IS NOT NULL OR EXISTS (SELECT 1 FROM provider_limits)
            OR EXISTS (SELECT 1 FROM turn_slots s WHERE s.thread_id = o.id) AS "mayWait"
        FROM threads o WHERE o.id = ${uuid(id)}
      `.pipe(asWork);
      if (found === undefined) {
        return { isUnfinished: false, isShown: false, standsIn: false, hasAnswered: true, mayWait: false };
      }
      const { pendingFailover, ...work } = found;
      return pendingFailover === null ? work : { ...work, pendingFailover };
    }),
    leftBehind: (server) =>
      Effect.flatMap(now, (time) =>
        sql`
          SELECT id::text, epoch, is_unfinished AS "isUnfinished",
            coalesce((
              SELECT max(i.seq) FROM thread_inbox i
              WHERE i.thread_id = t.id AND i.delivered_at IS NULL AND NOT i.held AND NOT i.throttled
            ), 0)::text AS newest
          FROM (
            SELECT o.id, coalesce(l.epoch, 0)::text AS epoch,
              -- Whoever asked was told that it failed, and would not hear of what it does after that by itself.
              o.state <> 'failed' AND ${isUnfinished} AS is_unfinished,
              -- One without a lease may just have been made by a server that is about to run it.
              CASE WHEN l.thread_id IS NULL THEN o.created_at < ${time} - interval '30 seconds'
                ELSE l.holder = ${server} OR l.expires_at <= ${databaseNow} END AS available,
              o.id IN (SELECT c.thread_id FROM left_calls c WHERE c.outcome IS NULL) AS has_calls
            FROM threads o LEFT JOIN thread_leases l ON l.thread_id = o.id
            WHERE ${isThere(sql, sql`o.project_id`)}
          ) t
          WHERE available AND (is_unfinished OR has_calls)
        `.pipe(asLeft),
      ),
    standing: (ids) =>
      sql`
        SELECT t.id::text, CASE WHEN t.state = 'running' THEN 'working' WHEN t.state = 'failed' OR NOT EXISTS (
          SELECT 1 FROM thread_inbox i WHERE i.thread_id = t.id AND i.delivered_at IS NULL AND NOT i.throttled
        ) THEN 'resting' ELSE 'stopped' END AS "is"
        FROM threads t WHERE t.id = ANY(${uuids(ids)}::text[]::uuid[])
      `.pipe(asStanding),
    setWakesAt: Effect.fn("ThreadStore.setWakesAt")(function* (id, at, count) {
      yield* sql`UPDATE threads SET wakes_at = ${timeOf(at)}, wakes_count = ${count} WHERE id = ${uuid(id)}`;
    }),
    forgetWakesAt: Effect.fn("ThreadStore.forgetWakesAt")(function* (but) {
      yield* sql`
        UPDATE threads SET wakes_at = NULL
        WHERE wakes_at IS NOT NULL AND NOT id = ANY(${uuids(but)}::text[]::uuid[])
      `;
    }),
    setSettings: Effect.fn("ThreadStore.setSettings")(function* (id, own) {
      const json = own === null ? null : yield* Effect.orDie(encodeSettings(own.settings));
      yield* sql`
        UPDATE threads SET settings = ${json}::text::jsonb,
          settings_until = ${timeOf(own?.until ?? null)}
        WHERE id = ${uuid(id)}
      `;
    }),
    setLevel: Effect.fn("ThreadStore.setLevel")(function* (id, level, isChosen = false) {
      const chosenAt = isChosen && level !== null ? yield* now : sql`NULL`;
      yield* sql`
        UPDATE threads SET level = ${level}, own_level = NULL, held_level = NULL, level_chosen_at = ${chosenAt}
        WHERE id = ${uuid(id)}
      `;
    }),
    holdLevel: Effect.fn("ThreadStore.holdLevel")(function* (id, level) {
      yield* level === null
        ? sql`
            UPDATE threads SET level = ${ownLevel}, own_level = NULL, held_level = NULL
            WHERE id = ${uuid(id)} AND held_level IS NOT NULL
          `
        : sql`
            UPDATE threads SET own_level = ${ownLevel}, level = ${level}, held_level = ${level}
            WHERE id = ${uuid(id)} AND (held_level IS DISTINCT FROM ${level} OR level IS DISTINCT FROM ${level})
          `;
    }),
    setAgent: Effect.fn("ThreadStore.setAgent")(function* (id, agent) {
      yield* sql`
        UPDATE threads SET agent_id = ${agent?.id ?? null}, agent_by_person = ${agent?.isByPerson ?? false},
          agent_takes = ${agent?.takes ?? []}::text[]
        WHERE id = ${uuid(id)}
      `;
    }),
    heldBy: Effect.fn("ThreadStore.heldBy")(function* (held) {
      const isHeld = sql`(agent_id IS NOT NULL OR held_level IS NOT NULL)`;
      const first =
        held._tag === "All"
          ? isHeld
          : held._tag === "Agent"
            ? sql`agent_id = ${uuid(held.id)}`
            : held._tag === "Thread"
              ? sql`id = ${uuid(held.id)}`
              : sql`${isHeld} AND project_id IN (
                  WITH RECURSIVE inside AS (
                    SELECT id FROM projects WHERE id = ANY(${uuids(held.ids)}::text[]::uuid[])
                    UNION SELECT p.id FROM projects p JOIN inside ON p.parent_id = inside.id
                  ) SELECT id FROM inside
                )`;
      const found = yield* sql`
        WITH RECURSIVE held AS (
          SELECT id, 0 AS far FROM threads WHERE ${first}
          UNION SELECT t.id, held.far + 1 FROM threads t JOIN held ON t.parent_id = held.id
        ) SELECT id::text FROM held GROUP BY id ORDER BY max(far), id
      `.pipe(asIds);
      return found.map(({ id }) => id);
    }),
    stirIfWorking: Effect.fn("ThreadStore.stirIfWorking")(function* (id) {
      yield* sql`
        UPDATE threads SET updated_at = ${yield* now}, closed_at = NULL
        WHERE id = ${uuid(id)} AND state = 'running' AND NOT woken
      `;
    }),

    takePositions: Effect.fn("ThreadStore.takePositions")(function* (id, count) {
      const [before] = yield* (
        count === 0
          ? sql`SELECT last_position::float8 AS last FROM threads WHERE id = ${uuid(id)} FOR NO KEY UPDATE`
          : sql`
              UPDATE threads SET last_position = last_position + ${count}::bigint WHERE id = ${uuid(id)}
              RETURNING (last_position - ${count}::bigint)::float8 AS last
            `
      ).pipe(asLast);
      return before === undefined ? undefined : before.last + 1;
    }),

    add: Effect.fn("ThreadStore.add")(function* ({ projectId, title, startedBy, agent, newId, ...choice }) {
      const time = yield* now;
      const { id } = yield* sql`
        INSERT INTO threads (
          id, project_id, title, model, engine, effort, speed, context, cache, profile_id, setup, started_by, started_call_id,
          is_awaited, agent_id, agent_by_person, agent_takes, created_at, updated_at
        ) VALUES (
          ${newId ?? sql`DEFAULT`}, ${projectId}, ${title}, ${yield* columnsOf(choice)}, ${startedBy?.threadId ?? null},
          ${startedBy?.callId ?? null}, ${startedBy?.isAwaited ?? false}, ${agent?.id ?? null}, ${agent?.isByPerson ?? false},
          ${agent?.takes ?? []}::text[], ${time}, ${time}
        ) RETURNING id::text
      `.pipe(asIds, inserted);
      return id;
    }),
    addBeside: Effect.fn("ThreadStore.addBeside")(function* (id, title, newId) {
      const time = yield* now;
      const [created] = yield* sql`
        INSERT INTO threads (
          id, project_id, title, model, engine, effort, speed, context, cache, profile_id, setup, instead_of, level,
          own_level, held_level, level_chosen_at, agent_id, agent_by_person, agent_takes, created_at, updated_at
        )
        SELECT coalesce(${newId ?? null}::uuid, gen_random_uuid()), project_id, ${title}, model, engine, effort, speed, context,
          cache, profile_id, setup, instead_of, level,
          -- Nobody is above the fork of a subagent, so what held it is its own.
          CASE WHEN parent_id IS NULL THEN own_level END, CASE WHEN parent_id IS NULL THEN held_level END,
          level_chosen_at, agent_id, agent_by_person, agent_takes, ${time}, ${time}
        FROM threads WHERE id = ${uuid(id)}
        RETURNING id::text
      `.pipe(asIds);
      return created?.id;
    }),
    addChild: Effect.fn("ThreadStore.addChild")(function* ({ parentId, callId, title, choice, agent }) {
      const time = yield* now;
      const what =
        choice === undefined
          ? // How long is chosen for a conversation that waits for a person, which this one does not.
            sql`model, engine, effort, speed, context, NULL::integer, profile_id, setup, instead_of`
          : sql`${yield* columnsOf(choice)}, NULL::jsonb`;
      const [created] = yield* sql`
        INSERT INTO threads (
          project_id, title, model, engine, effort, speed, context, cache, profile_id, setup, instead_of, state, parent_id,
          parent_call_id, level, agent_id, agent_name, agent_takes, created_at, updated_at
        )
        SELECT project_id, ${title}, ${what}, 'running', id, ${callId}, ${ownLevel}, ${agent?.id ?? null}::uuid,
          (SELECT name FROM agents WHERE id = ${agent?.id ?? null}::uuid),
          ${agent?.takes ?? []}::text[], ${time}, ${time}
        FROM threads WHERE id = ${uuid(parentId)}
        ON CONFLICT (parent_id, parent_call_id) DO NOTHING RETURNING id::text
      `.pipe(asIds);
      return created?.id;
    }),

    setTitle: Effect.fn("ThreadStore.setTitle")(function* (id, title) {
      yield* sql`UPDATE threads SET title = ${title} WHERE id = ${uuid(id)}`;
    }),
    setUnread: Effect.fn("ThreadStore.setUnread")(function* (id, unread) {
      yield* sql`UPDATE threads SET unread = ${unread} WHERE id = ${uuid(id)}`;
    }),
    setQuiet: Effect.fn("ThreadStore.setQuiet")(function* (id, isQuiet) {
      yield* sql`UPDATE threads SET is_quiet = ${isQuiet} WHERE id = ${uuid(id)}`;
    }),
    choiceOf: Effect.fn("ThreadStore.choiceOf")(function* (id) {
      const [found] = yield* sql`
        SELECT model, engine, effort, speed, context, cache, profile_id::text AS "profileId", setup, instead_of AS "insteadOf"
        FROM threads WHERE id = ${uuid(id)}
      `.pipe(asChoices);
      if (found === undefined) {
        return undefined;
      }
      const { insteadOf, ...choice } = found;
      return { choice, insteadOf };
    }),
    choose: (id, choice) => choose(id, choice, null),
    lockFailovers: (provider) =>
      Effect.asVoid(sql`SELECT pg_advisory_xact_lock(hashtext(${`loft: failover ${provider}`}))`),
    setPendingFailover: Effect.fn("ThreadStore.setPendingFailover")(function* (id, pending) {
      const json = pending === null ? null : yield* Effect.orDie(encodePending(pending));
      yield* sql`UPDATE threads SET pending_failover = ${json}::text::jsonb WHERE id = ${uuid(id)}`;
    }),
    resetFailovers: Effect.fn("ThreadStore.resetFailovers")(function* ({ provider, model }, at) {
      if (model !== null && partsOf(model).provider !== provider) {
        return;
      }

      const matches =
        model === null
          ? sql`pending_failover->>'reason' = 'auth' AND starts_with(pending_failover->>'model', ${`${provider}/`})`
          : sql`pending_failover->>'reason' <> 'auth' AND pending_failover->>'model' = ${model}`;
      yield* sql`
        UPDATE threads SET pending_failover = jsonb_set(pending_failover, '{until}', to_jsonb(${at}::bigint))
        WHERE pending_failover IS NOT NULL AND ${matches}
      `;
    }),
    standIn: choose,
    followProfile: Effect.fn("ThreadStore.followProfile")(function* (
      id,
      { model, engine, effort, speed = "normal", setup },
      { projectId, zones },
    ) {
      if (projectId !== undefined) {
        yield* sql`
          WITH RECURSIVE inside AS (
            SELECT ${projectId}::uuid AS id UNION ALL SELECT p.id FROM projects p JOIN inside ON p.parent_id = inside.id
          ) UPDATE threads SET profile_id = NULL WHERE profile_id = ${uuid(id)} AND project_id NOT IN (SELECT id FROM inside)
        `;
      } else if (zones !== undefined) {
        yield* sql`
          UPDATE threads t SET profile_id = NULL FROM projects p
          WHERE t.profile_id = ${uuid(id)} AND t.project_id = p.id
            AND (p.zone_id = ANY(${uuids(namedIn(zones))}::text[]::uuid[])) = ${zones._tag === "All"}
        `;
      }
      yield* sql`
        UPDATE threads SET engine = ${engine}, model = ${model}, effort = ${effort}, speed = ${speed}, context = NULL, cache = NULL,
          setup = ${yield* setupColumn(sql, setup)},
          -- As where a person chooses another model for one of them.
          resume_at = CASE WHEN model = ${model} THEN resume_at END
        WHERE profile_id = ${uuid(id)}
      `;
    }),
    setHandover: Effect.fn("ThreadStore.setHandover")(function* (id, handover) {
      const options = yield* Effect.orDie(encodeOptions(handover?.options ?? null));
      yield* sql`
        UPDATE threads SET handover = ${handover?.way ?? null},
          handover_options = nullif(${options}::text::jsonb, 'null')
        WHERE id = ${uuid(id)}
      `;
    }),
    touch: Effect.fn("ThreadStore.touch")(function* (id) {
      yield* sql`UPDATE threads SET updated_at = ${yield* now} WHERE id = ${uuid(id)}`;
    }),
    settle: Effect.fn("ThreadStore.settle")(function* (id, isSettled) {
      const time = yield* now;
      yield* isSettled
        ? sql`
            UPDATE threads SET closed_at = coalesce(closed_at, ${time}), is_kept_open = false, resume_at = NULL
            WHERE id = ${uuid(id)}
          `
        : sql`UPDATE threads SET closed_at = NULL, is_kept_open = true, reopened_at = ${time} WHERE id = ${uuid(id)}`;
    }),
    openWithParent: Effect.fn("ThreadStore.openWithParent")(function* (id) {
      yield* sql`
        UPDATE threads SET closed_at = NULL WHERE closed_at IS NOT NULL AND id IN (
          SELECT o.id FROM threads o WHERE o.id = ${uuid(id)}
          UNION SELECT o.parent_id FROM threads o WHERE o.id = ${uuid(id)}
        )
      `;
    }),
    setState: Effect.fn("ThreadStore.setState")(function* (id, state, result) {
      yield* sql`
        UPDATE threads SET state = ${state}, result = ${result ?? null}, resume_at = NULL, wakes_at = NULL,
          woken = woken AND ${state} = 'running',
          updated_at = CASE WHEN woken AND ${state} = 'running' THEN updated_at ELSE ${yield* now} END,
          closed_at = CASE WHEN NOT woken OR ${state} = 'running' THEN closed_at END,
          unread = parent_id IS NULL AND (unread OR (state = 'running' AND ${state} <> 'running'))
        WHERE id = ${uuid(id)}
      `;
    }),
    showState: Effect.fn("ThreadStore.showState")(function* (id, state) {
      // Who follows the thread is told by the write, also if this is no other state.
      yield* sql`UPDATE threads SET result = NULL, state = ${state}, resume_at = NULL WHERE id = ${uuid(id)}`;
    }),
    endQuietly: Effect.fn("ThreadStore.endQuietly")(function* (id) {
      yield* sql`UPDATE threads SET state = 'idle', woken = false WHERE id = ${uuid(id)}`;
    }),
    holdWoken: Effect.fn("ThreadStore.holdWoken")(function* (id) {
      const [held] = yield* sql`
        SELECT CASE WHEN woken THEN project_id::text END AS "projectId" FROM threads
        WHERE id = ${uuid(id)} FOR NO KEY UPDATE
      `.pipe(asWoken);
      return held?.projectId ?? undefined;
    }),
    stir: Effect.fn("ThreadStore.stir")(function* (id, by) {
      const isPersons = by === "person";
      const isOnlyWoken =
        isPersons || by === "message"
          ? sql`false`
          : by === "woke" || by === "asked"
            ? sql`(woken OR state <> 'running')`
            : sql`woken`;
      const isUnseen = by === "asked" ? sql`false` : isOnlyWoken;
      yield* sql`
        UPDATE threads SET result = NULL, state = CASE WHEN queued_at IS NULL OR ${isPersons}::boolean THEN 'running' ELSE state END,
          queued_at = CASE WHEN NOT ${isPersons}::boolean THEN queued_at END,
          queued_for = CASE WHEN NOT ${isPersons}::boolean THEN queued_for END,
          resume_at = NULL, wakes_at = NULL, woken = ${isOnlyWoken},
          updated_at = CASE WHEN ${isUnseen} THEN updated_at ELSE ${yield* now} END,
          closed_at = CASE WHEN ${isUnseen} OR ${by === "goingOn"}::boolean THEN closed_at END,
          is_kept_open = is_kept_open AND NOT ${isPersons}::boolean,
          reopened_at = CASE WHEN ${isPersons}::boolean THEN ${yield* now} ELSE reopened_at END
        WHERE id = ${id}
      `;
    }),
    addSideUse: Effect.fn("ThreadStore.addSideUse")(function* (id, used) {
      const [before] = yield* sql`
        SELECT side_used AS used, project_id::text AS "projectId" FROM threads WHERE id = ${uuid(id)} FOR NO KEY UPDATE
      `.pipe(asUsed);
      if (before === undefined) {
        return undefined;
      }
      const sum = yield* Effect.orDie(encodeUsed(addUsed(before.used, used)));
      yield* sql`UPDATE threads SET side_used = ${sum}::text::jsonb WHERE id = ${uuid(id)}`;
      return before.projectId;
    }, sql.withTransaction),

    setResume: Effect.fn("ThreadStore.setResume")(function* (id, at) {
      yield* sql`UPDATE threads SET resume_at = ${timeOf(at)} WHERE id = ${uuid(id)}`;
    }),
    cancelResume: Effect.fn("ThreadStore.cancelResume")(function* (id) {
      yield* sql`UPDATE threads SET resume_at = NULL WHERE id = ${uuid(id)} AND resume_at IS NOT NULL`;
    }),
    cancelResumesIn: Effect.fn("ThreadStore.cancelResumesIn")(function* (ids) {
      yield* sql`UPDATE threads SET resume_at = NULL WHERE resume_at IS NOT NULL AND project_id = ANY(${uuids(ids)}::text[]::uuid[])`;
    }),
    failResume: Effect.fn("ThreadStore.failResume")(function* (id) {
      yield* sql`UPDATE threads SET resume_at = NULL, unread = true WHERE id = ${uuid(id)}`;
    }),
    due: (at) =>
      sql`SELECT id::text FROM threads WHERE resume_at <= ${timeOf(at)} ORDER BY resume_at, id`.pipe(
        asIds,
        Effect.map(idsOf),
      ),
    dueSince: (id, at) =>
      sql`
        SELECT ${millisOf(sql, "resume_at")} AS at FROM threads
        WHERE id = ${uuid(id)} AND resume_at <= ${timeOf(at)} FOR NO KEY UPDATE
      `.pipe(
        asTimes,
        Effect.map(([due]) => due?.at ?? undefined),
      ),
    nextResume: (after) =>
      sql`SELECT ${millisOf(sql, sql`min(resume_at)`)} AS at FROM threads WHERE resume_at > ${timeOf(after)}`.pipe(
        asTimes,
        Effect.map(([first]) => first?.at ?? undefined),
      ),
  });
});

export const ThreadStoreLive = Layer.effect(ThreadStore, makeThreadStore());
