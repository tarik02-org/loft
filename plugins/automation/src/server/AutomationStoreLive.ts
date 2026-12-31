import { apart, makeFitting, millisOf, RowBroken, rows, uuid, uuids } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import * as Domain from "../Automation.ts";
import { CallId } from "@loft/domain/CallId";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { AutomationStore, StoredAutomation, StoredRun } from "./AutomationStore.ts";
import type { WriteAutomation } from "./AutomationStore.ts";

const RUNS_SHOWN = 50;

const asAutomations = rows(StoredAutomation);
const automationsApart = apart(StoredAutomation);
const asRuns = rows(Domain.Run);
const asStoredRuns = rows(StoredRun);
const asIds = rows(Schema.Struct({ id: Domain.AutomationId }));
const asAsked = rows(
  Schema.Struct({
    threadId: Schema.NullOr(ThreadId),
    callId: Schema.NullOr(CallId),
    saidAt: Schema.Finite,
  }),
);
const asTimes = rows(Schema.Struct({ at: Schema.Finite }));
const asSecrets = rows(Schema.Struct({ sealed: Schema.NullOr(Schema.Uint8Array) }));
const asSealed = rows(Schema.Struct({ name: Schema.String, sealed: Schema.Uint8Array }));
const asThings = rows(Schema.Struct({ thing: Schema.String, isMissing: Schema.Boolean }));
const asCounts = rows(Schema.Struct({ count: Schema.Int }));
const asCounted = rows(Schema.Struct({ projectId: ProjectId, count: Schema.Int }));
const encodeTrigger = Schema.encodeEffect(Schema.fromJsonString(Domain.Trigger));
const encodeDestination = Schema.encodeEffect(Schema.fromJsonString(Domain.Destination));

export const makeAutomationStore = Effect.fn("makeAutomationStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting)("automations", StoredAutomation);

  const runShown = sql`
    r.id::text, ${millisOf(sql, "r.created_at")} AS at, r.state, r.thread_id::text AS "threadId", r.detail
  `;
  const automations = (condition: Statement.Fragment, order = sql`a.created_at DESC, a.id`) => sql`
    SELECT a.id::text, a.project_id::text AS "projectId", a.title, a.prompt, a.trigger, a.destination,
      a.is_on AS "isOn", a.made_by::text AS "madeBy", CASE WHEN a.is_on THEN ${millisOf(sql, "a.next_at")} END AS "nextAt",
      ${millisOf(sql, "a.created_at")} AS "createdAt", a.hook_key::text AS "hookKey",
      a.hook_secret IS NOT NULL AS "hasSecret", a.ceiling::text AS standing, a.problem,
      CASE WHEN a.missed_since IS NOT NULL THEN json_build_object(
        'count', a.missed, 'since', ${millisOf(sql, "a.missed_since")}
      ) END AS missed,
      CASE WHEN a.refused_at IS NOT NULL THEN json_build_object(
        'unproven', a.unproven, 'tooMany', a.too_many, 'at', ${millisOf(sql, "a.refused_at")}
      ) END AS refused, (SELECT row_to_json(latest) FROM (
        SELECT ${runShown} FROM plugin_automation.automation_runs r WHERE r.automation_id = a.id ORDER BY r.created_at DESC, r.id LIMIT 1
      ) latest) AS "lastRun"
    FROM plugin_automation.automations a WHERE ${condition} ORDER BY ${order}
  `;
  const one = Effect.fnUntraced(function* (condition: Statement.Fragment) {
    const {
      fitting: [automation],
      broken: [id],
    } = yield* automationsApart(automations(condition));
    return id === undefined ? automation : yield* new RowBroken({ table: "automations", id });
  });
  const runs = (condition: Statement.Fragment) =>
    sql`
      SELECT ${runShown} FROM plugin_automation.automation_runs r WHERE ${condition} ORDER BY r.created_at DESC, r.id LIMIT ${RUNS_SHOWN}
    `.pipe(asRuns);

  const columns = Effect.fnUntraced(function* ({ trigger, destination }: WriteAutomation) {
    return {
      trigger: sql`${yield* encodeTrigger(trigger)}::text::jsonb`,
      destination: sql`${yield* encodeDestination(destination)}::text::jsonb`,
      threadId: destination._tag === "Thread" ? destination.threadId : null,
    };
  }, Effect.orDie);

  const putThings = (id: Domain.AutomationId, things: ReadonlyArray<string>) =>
    things.length === 0
      ? Effect.void
      : sql`
          INSERT INTO plugin_automation.automation_things (automation_id, thing)
          SELECT ${id}::uuid, thing FROM unnest(${things}::text[]) AS thing
          ON CONFLICT (automation_id, thing) DO UPDATE SET is_missing = false
          WHERE automation_things.is_missing
        `;

  return AutomationStore.of({
    all: Effect.all({
      automations: asAutomations(automations(sql`true`)),
      runs: sql`
        SELECT ${runShown}, r.automation_id::text AS "automationId", r.key FROM plugin_automation.automation_runs r
        ORDER BY r.created_at DESC, r.id
      `.pipe(asStoredRuns),
    }),
    list: fitting(automations(sql`true`)),
    get: (id) => one(sql`a.id = ${uuid(id)}`),
    withKey: (hookKey) => one(sql`a.hook_key = ${uuid(hookKey)}`),
    madeIn: ({ threadId, callId }) =>
      Effect.map(
        asIds(
          sql`SELECT id::text FROM plugin_automation.automations WHERE made_by = ${threadId} AND call_id = ${callId}`,
        ),
        ([automation]) => automation?.id,
      ),
    askedFor: (which) =>
      Effect.map(
        sql`
          SELECT a.made_by::text AS "threadId", a.call_id AS "callId",
            coalesce(${millisOf(sql, "a.changed_at")}, ${millisOf(sql, "a.created_at")}) AS "saidAt"
          FROM plugin_automation.automations a
          WHERE a.id = ${
            "id" in which
              ? uuid(which.id)
              : sql`(
                  SELECT r.automation_id FROM plugin_automation.automation_runs r JOIN plugin_automation.automations o
                    ON o.id = r.automation_id
                  WHERE r.thread_id = ${uuid(which.began)} AND o.thread_id IS NULL ORDER BY r.created_at LIMIT 1
                )`
          }
        `.pipe(asAsked),
        ([asked]) =>
          asked === undefined
            ? undefined
            : {
                saidAt: asked.saidAt,
                madeIn:
                  asked.callId === null
                    ? null
                    : asked.threadId === null
                      ? undefined
                      : { threadId: asked.threadId, callId: asked.callId },
              },
      ),
    due: (at) =>
      Effect.map(fitting(automations(sql`a.is_on AND a.next_at <= ${timeOf(at)}`, sql`a.next_at`)), (found) =>
        found.map(({ id }) => id),
      ),
    nextAfter: (time) =>
      Effect.map(
        sql`
          SELECT ${millisOf(sql, "next_at")} AS at FROM plugin_automation.automations WHERE is_on AND next_at > ${timeOf(time)}
          ORDER BY next_at LIMIT 1
        `.pipe(asTimes),
        ([next]) => next?.at,
      ),

    lock: Effect.fn("AutomationStore.lock")(function* (id) {
      yield* sql`SELECT 1 FROM plugin_automation.automations WHERE id = ${uuid(id)} FOR UPDATE`;
    }),
    lockFree: Effect.fn("AutomationStore.lockFree")(function* (id) {
      return (
        (yield* sql`SELECT 1 FROM plugin_automation.automations WHERE id = ${uuid(id)} FOR UPDATE SKIP LOCKED`).length >
        0
      );
    }),
    add: Effect.fn("AutomationStore.add")(function* (automation, by, newId) {
      const { projectId, title, prompt, isOn, nextAt } = automation;
      const { trigger, destination, threadId } = yield* columns(automation);
      const { id } = yield* sql`
        INSERT INTO plugin_automation.automations (
          id, project_id, title, prompt, trigger, destination, thread_id, is_on, made_by, call_id, next_at, ceiling,
          created_at
        ) VALUES (
          ${newId ?? sql`DEFAULT`}, ${projectId}, ${title}, ${prompt}, ${trigger}, ${destination}, ${threadId}, ${isOn},
          ${by?.threadId ?? null}, ${by?.callId ?? null}, ${timeOf(nextAt)},
          ${automation.standing}::text::jsonb, ${yield* now}
        ) RETURNING id::text
      `.pipe(asIds, inserted);
      return id;
    }),
    change: Effect.fn("AutomationStore.change")(function* (id, automation) {
      const { projectId, title, prompt, isOn, nextAt } = automation;
      const { trigger, destination, threadId } = yield* columns(automation);
      yield* sql`
        UPDATE plugin_automation.automations SET project_id = ${projectId}, title = ${title}, prompt = ${prompt}, trigger = ${trigger},
          destination = ${destination}, thread_id = ${threadId}, is_on = ${isOn}, next_at = ${timeOf(nextAt)},
          ceiling = ${automation.standing}::text::jsonb, changed_at = ${yield* now}
        WHERE id = ${id}
      `;
    }),
    turn: Effect.fn("AutomationStore.turn")(function* (id, isOn, nextAt) {
      yield* sql`UPDATE plugin_automation.automations SET is_on = ${isOn}, next_at = ${timeOf(nextAt)},
          missed = 0, missed_since = NULL, changed_at = ${isOn ? yield* now : sql`changed_at`} WHERE id = ${id}`;
    }),
    setNext: Effect.fn("AutomationStore.setNext")(function* (id, nextAt) {
      yield* sql`UPDATE plugin_automation.automations SET next_at = ${timeOf(nextAt)} WHERE id = ${id}`;
    }),
    miss: Effect.fn("AutomationStore.miss")(function* (id, at, count) {
      yield* sql`
        UPDATE plugin_automation.automations
        SET missed = missed + ${count}, missed_since = coalesce(missed_since, ${timeOf(at)}) WHERE id = ${id}
      `;
    }),
    missed: Effect.map(
      asIds(
        sql`SELECT id::text FROM plugin_automation.automations WHERE missed_since IS NOT NULL ORDER BY missed_since, id`,
      ),
      (all) => all.map(({ id }) => id),
    ),
    forgetMissed: Effect.fn("AutomationStore.forgetMissed")(function* (id) {
      yield* sql`UPDATE plugin_automation.automations SET missed = 0, missed_since = NULL WHERE id = ${id}`;
    }),
    remove: Effect.fn("AutomationStore.remove")(function* (id) {
      yield* sql`DELETE FROM plugin_automation.automations WHERE id = ${uuid(id)}`;
    }),
    secret: (id) =>
      Effect.map(
        asSecrets(sql`SELECT hook_secret AS sealed FROM plugin_automation.automations WHERE id = ${id}`),
        ([found]) => found?.sealed ?? null,
      ),
    sealed: sql`
      SELECT id::text AS name, hook_secret AS sealed FROM plugin_automation.automations WHERE hook_secret IS NOT NULL
    `.pipe(asSealed),
    setSecret: Effect.fn("AutomationStore.setSecret")(function* (id, sealed) {
      yield* sql`UPDATE plugin_automation.automations SET hook_secret = ${sealed} WHERE id = ${id}`;
    }),

    things: (id) =>
      Effect.map(
        sql`
          SELECT thing, is_missing AS "isMissing" FROM plugin_automation.automation_things WHERE automation_id = ${id}
        `.pipe(asThings),
        (all) => new Map(all.map(({ thing, isMissing }) => [thing, isMissing])),
      ),
    noteLook: Effect.fn("AutomationStore.noteLook")(function* (id, { there, missing, gone }) {
      yield* putThings(id, there);
      yield* sql`
        UPDATE plugin_automation.automation_things SET is_missing = true
        WHERE automation_id = ${id} AND thing = ANY(${missing}::text[])
      `;
      yield* sql`
        DELETE FROM plugin_automation.automation_things WHERE automation_id = ${id} AND thing = ANY(${gone}::text[])
      `;
    }, sql.withTransaction),
    beginLooking: Effect.fn("AutomationStore.beginLooking")(function* (id, things) {
      yield* sql`DELETE FROM plugin_automation.automation_things WHERE automation_id = ${id}`;
      yield* putThings(id, things);
      yield* sql`UPDATE plugin_automation.automations SET problem = NULL WHERE id = ${id} AND problem IS NOT NULL`;
    }, sql.withTransaction),
    setProblem: Effect.fn("AutomationStore.setProblem")(function* (id, problem) {
      yield* sql`
        UPDATE plugin_automation.automations SET problem = ${problem}
        WHERE id = ${id} AND problem IS DISTINCT FROM ${problem}
      `;
    }),

    follow: Effect.fn("AutomationStore.follow")(function* (threadIds, to) {
      yield* sql`
        UPDATE plugin_automation.automations SET project_id = ${to}
        WHERE thread_id = ANY(${uuids(threadIds)}::text[]::uuid[])
      `;
    }),

    addRefused: Effect.fn("AutomationStore.addRefused")(function* (id, { unproven, tooMany, at }) {
      yield* sql`
        UPDATE plugin_automation.automations
        SET unproven = unproven + ${unproven}, too_many = too_many + ${tooMany}, refused_at = ${timeOf(at)}
        WHERE id = ${id}
      `;
    }),
    forgetRefused: Effect.fn("AutomationStore.forgetRefused")(function* (id) {
      yield* sql`
        UPDATE plugin_automation.automations SET unproven = 0, too_many = 0, refused_at = NULL
        WHERE id = ${id} AND refused_at IS NOT NULL
      `;
    }),
    countIn: (ids) =>
      sql`
        SELECT project_id::text AS "projectId", count(*)::int AS count FROM plugin_automation.automations
        WHERE project_id = ANY(${uuids(ids)}::text[]::uuid[]) GROUP BY 1
      `.pipe(asCounted),

    runs: (id) => runs(sql`r.automation_id = ${uuid(id)}`),
    run: (id, key) => Effect.map(runs(sql`r.automation_id = ${id} AND r.key = ${key}`), ([run]) => run),
    addRun: Effect.fn("AutomationStore.addRun")(function* (id, key, run) {
      const time = yield* now;
      const [threadId, detail] = run.state === "Started" ? [run.threadId, null] : [null, run.detail];
      const added = yield* sql`
        INSERT INTO plugin_automation.automation_runs (automation_id, key, state, thread_id, detail, created_at)
        VALUES (${id}, ${key}, ${run.state}, ${threadId}, ${detail}, ${time}) ON CONFLICT DO NOTHING RETURNING id
      `;
      yield* sql`
        DELETE FROM plugin_automation.automation_runs WHERE automation_id = ${id} AND created_at < ${time} - interval '30 days'
      `;
      return added.length > 0;
    }, sql.withTransaction),
    countLately: (id, keyStart) =>
      Effect.flatMap(now, (time) =>
        Effect.map(
          sql`
            SELECT count(*)::int AS count FROM plugin_automation.automation_runs
            WHERE automation_id = ${id} AND starts_with(key, ${keyStart}) AND created_at > ${time} - interval '1 hour'
          `.pipe(asCounts),
          ([lately]) => lately?.count ?? 0,
        ),
      ),
  });
});

export const AutomationStoreLive = Layer.effect(AutomationStore, makeAutomationStore());
