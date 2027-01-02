import { inserted } from "@loft/database/statements";
import { now, timeOf } from "@loft/database/time";
import { apart, makeFitting, millisOf, RowBroken, rows, uuid } from "@loft/database/Store";
import * as Subscription from "@loft/domain/Subscription";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { LOFT } from "@loft/domain/Subscription";
import type { ThreadId } from "@loft/domain/Thread";
import type { CallId } from "@loft/domain/CallId";
import type { McpServerName } from "@loft/domain/McpServer";
import { jsonOfMark } from "../history/Mark.ts";
import { isThere, isThreadThere } from "../history/thatAreThere.ts";
import { Hook, Kept, SubscriptionStore } from "./SubscriptionStore.ts";
import type { Which } from "./SubscriptionStore.ts";

const asShown = rows(Subscription.Subscription);
const asKept = rows(Kept);
const hooksApart = apart(Hook);
const asIds = rows(Schema.Struct({ id: Subscription.SubscriptionId }));
const asSettled = rows(Schema.Struct({ isSettled: Schema.Boolean }));
const asCounted = rows(Schema.Struct({ isLast: Schema.Boolean }));
const asEnded = rows(Schema.Struct({ hasStarted: Schema.Boolean }));
const encodeArguments = Schema.encodeEffect(Schema.fromJsonString(Subscription.NewSubscription.fields.arguments));

export const makeSubscriptionStore = Effect.fn("makeSubscriptionStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = yield* makeFitting();
  const fittingShown = fitting("subscriptions", Subscription.Subscription);
  const fittingKept = fitting("subscriptions", Kept);
  const until = sql`json_build_object('events', until_events, 'at', ${millisOf(sql, "until_at")})`;

  const shown = (condition: Statement.Fragment) =>
    Effect.flatMap(
      now,
      (time) => sql`
        SELECT id::text, thread_id::text AS "threadId", server, event, arguments, note, ${until} AS until,
          CASE WHEN call_id IS NULL THEN 'person' ELSE 'agent' END AS by, events,
          CASE state WHEN 'active' THEN json_build_object('_tag', 'Active')
            ELSE json_build_object(
              '_tag', 'Ended', 'at', ${millisOf(sql, "state_at")}, 'reason', end_reason, 'detail', end_detail
            ) END AS state,
          ${millisOf(sql, "last_event_at")} AS "lastEventAt", ${millisOf(sql, "created_at")} AS "createdAt",
          CASE WHEN state = 'active' AND (started_at IS NULL OR failing_since < ${time} - interval '1 minute')
            AND failing_since IS NOT NULL
            THEN json_build_object('message', failure, 'since', ${millisOf(sql, "failing_since")}) END AS problem
        FROM subscriptions WHERE ${condition} ORDER BY created_at DESC, id
      `,
    );

  const kept = (condition: Statement.Fragment) =>
    sql`
      SELECT s.id::text, s.thread_id::text AS "threadId", t.project_id::text AS "projectId", s.server, s.event,
        s.arguments, s.note, ${until} AS until, ${millisOf(sql, "started_at")} AS "startedAt", s.cursor,
        s.hook_key::text AS "hookKey", s.hook_id AS "hookId", ${millisOf(sql, "hook_until")} AS "hookUntil",
        s.ceiling, s.call_id AS "callId"
      FROM subscriptions s JOIN threads t ON t.id = s.thread_id WHERE ${condition} ORDER BY s.created_at, s.id
    `;

  const conditionOf = ({ server, projectId, state }: Which) =>
    sql.and([
      sql`true`,
      ...(server === undefined ? [] : [sql`s.server = ${server}`]),
      // Those of a project are asked for to end them, also once it was deleted.
      projectId === undefined ? isThere(sql, sql`t.project_id`) : sql`t.project_id = ${uuid(projectId)}`,
      ...(state === undefined ? [] : [sql`s.state = ${state}`]),
    ]);

  const all = Effect.all({ shown: asShown(shown(sql`true`)), kept: asKept(kept(sql`true`)) });

  const recent = Effect.flatMap(now, (time) =>
    fittingShown(
      shown(sql`
        (state <> 'ended' OR state_at > ${time} - interval '7 days') AND ${isThreadThere(sql, sql`thread_id`)}
      `),
    ),
  );

  const shownInStore: SubscriptionStore["Service"]["shown"] = Effect.fn("SubscriptionStore.shown")((id) =>
    Effect.map(asShown(shown(sql`id = ${uuid(id)}`)), ([subscription]) => subscription),
  );

  const keptInStore = Effect.fn("SubscriptionStore.kept")((which: Which) => fittingKept(kept(conditionOf(which))));

  const get: SubscriptionStore["Service"]["get"] = Effect.fn("SubscriptionStore.get")((id) =>
    Effect.map(
      asKept(kept(sql`s.id = ${uuid(id)} AND ${isThere(sql, sql`t.project_id`)}`)),
      ([subscription]) => subscription,
    ),
  );

  const lockProject = Effect.fn("SubscriptionStore.lockProject")(
    ({ threadId, projectId }: Pick<Kept, "threadId" | "projectId">) =>
      Effect.map(
        sql`
        SELECT 1 FROM projects p JOIN threads t ON t.project_id = p.id
        WHERE t.id = ${uuid(threadId)} AND p.id = ${uuid(projectId)} AND p.deleted_at IS NULL
        FOR SHARE OF p
      `,
        (found) => found.length > 0,
      ),
  );

  const ofHook = Effect.fn("SubscriptionStore.ofHook")((key: string) =>
    Effect.map(
      asKept(kept(sql`s.hook_key = ${uuid(key)} AND ${isThere(sql, sql`t.project_id`)}`)),
      ([subscription]) => subscription,
    ),
  );

  const isSettled: SubscriptionStore["Service"]["isSettled"] = Effect.fn("SubscriptionStore.isSettled")((id) =>
    sql`
      SELECT started_at IS NOT NULL OR failure IS NOT NULL OR state <> 'active' AS "isSettled"
      FROM subscriptions WHERE id = ${id}
    `.pipe(
      asSettled,
      Effect.map(([row]) => row?.isSettled),
    ),
  );

  const madeBy = Effect.fn("SubscriptionStore.madeBy")((threadId: ThreadId, callId: CallId) =>
    sql`SELECT id::text FROM subscriptions WHERE thread_id = ${threadId} AND call_id = ${callId}`.pipe(
      asIds,
      Effect.map(([row]) => row?.id),
    ),
  );

  const like: SubscriptionStore["Service"]["like"] = Effect.fn("SubscriptionStore.like")(function* (
    threadId,
    { server, event, arguments: input },
  ) {
    const [row] = yield* sql`
      SELECT id::text FROM subscriptions WHERE thread_id = ${threadId} AND server = ${server} AND event = ${event}
        AND arguments = ${yield* Effect.orDie(encodeArguments(input))}::text::jsonb AND state <> 'ended'
    `.pipe(asIds);
    return row?.id;
  });

  const add: SubscriptionStore["Service"]["add"] = Effect.fn("SubscriptionStore.add")(function* (
    threadId,
    { server, event, note, until: { events, at }, arguments: input },
    { callId, ceiling, newId },
  ) {
    const time = yield* now;
    const { id } = yield* sql`
      INSERT INTO subscriptions (
        id, thread_id, call_id, server, event, arguments, note, until_events, until_at, started_at, ceiling,
        created_at, state_at
      ) VALUES (
        ${newId ?? sql`DEFAULT`}, ${threadId}, ${callId}, ${server}, ${event},
        ${yield* Effect.orDie(encodeArguments(input))}::text::jsonb, ${note}, ${events},
        ${timeOf(at)}, ${server === LOFT ? time : null},
        ${yield* jsonOfMark(ceiling)}::text::jsonb, ${time}, ${time}
      ) RETURNING id::text
    `.pipe(asIds, inserted);
    return id;
  });

  const remove: SubscriptionStore["Service"]["remove"] = Effect.fn("SubscriptionStore.remove")(function* (id) {
    yield* sql`DELETE FROM subscriptions WHERE id = ${id}`;
  });

  const change: SubscriptionStore["Service"]["change"] = Effect.fn("SubscriptionStore.change")(function* (
    id,
    { note, moreEvents, at, ceiling },
  ) {
    const set = [
      sql`ceiling = ${yield* jsonOfMark(ceiling)}::text::jsonb`,
      ...(note === undefined ? [] : [sql`note = ${note}`]),
      ...(moreEvents === undefined ? [] : [sql`until_events = events + ${moreEvents}::integer`]),
      ...(at === undefined ? [] : [sql`until_at = ${timeOf(at)}`]),
    ];
    const found = yield* sql`
      UPDATE subscriptions SET ${sql.csv(set)} WHERE id = ${uuid(id)} AND state = 'active'
        AND (server <> ${LOFT} OR call_id IS NOT NULL OR (
          (until_events IS NULL OR events + ${moreEvents ?? 0}::integer <= until_events)
          AND (until_at IS NULL OR ${at === undefined ? sql`TRUE` : sql`${timeOf(at)} <= until_at`})
        )) RETURNING id
    `;
    return found.length > 0;
  });

  const setStarted: SubscriptionStore["Service"]["setStarted"] = Effect.fn("SubscriptionStore.setStarted")(
    function* (id) {
      const found = yield* sql`
      UPDATE subscriptions SET started_at = coalesce(started_at, ${yield* now}), failure = NULL, failing_since = NULL
      WHERE id = ${id} AND state = 'active' RETURNING id
    `;
      return found.length > 0;
    },
  );

  const isActive: SubscriptionStore["Service"]["isActive"] = Effect.fn("SubscriptionStore.isActive")((id) =>
    Effect.map(sql`SELECT 1 FROM subscriptions WHERE id = ${id} AND state = 'active'`, (found) => found.length > 0),
  );

  const setCursor: SubscriptionStore["Service"]["setCursor"] = Effect.fn("SubscriptionStore.setCursor")(
    function* (id, cursor) {
      yield* sql`UPDATE subscriptions SET cursor = ${cursor} WHERE id = ${id}`;
    },
  );

  const count: SubscriptionStore["Service"]["count"] = Effect.fn("SubscriptionStore.count")((id) =>
    Effect.flatMap(now, (time) =>
      sql`
        UPDATE subscriptions SET events = events + 1, last_event_at = ${time}
        WHERE id = ${id} AND state <> 'ended'
        RETURNING coalesce(events >= until_events, false) AS "isLast"
      `.pipe(
        asCounted,
        Effect.map(([counted]) => counted),
      ),
    ),
  );

  const end: SubscriptionStore["Service"]["end"] = Effect.fn("SubscriptionStore.end")((id, reason, detail) =>
    Effect.flatMap(now, (time) =>
      sql`
        UPDATE subscriptions SET state = 'ended', state_at = ${time}, end_reason = ${reason}, end_detail = ${detail},
          failure = NULL, failing_since = NULL, hook_secret = NULL, hook_id = NULL, hook_until = NULL
        WHERE id = ${id} AND state <> 'ended' RETURNING started_at IS NOT NULL AS "hasStarted"
      `.pipe(
        asEnded,
        Effect.map(([ended]) => ended),
      ),
    ),
  );

  const setFailing = Effect.fn("SubscriptionStore.setFailing")(function* (server: McpServerName, failure: string) {
    yield* sql`
      UPDATE subscriptions SET failure = ${failure}, failing_since = coalesce(failing_since, ${yield* now})
      WHERE server = ${server} AND state = 'active'
    `;
  });

  const setReached = Effect.fn("SubscriptionStore.setReached")(function* (server: McpServerName) {
    yield* sql`
      UPDATE subscriptions SET failure = NULL, failing_since = NULL
      WHERE server = ${server} AND failing_since IS NOT NULL AND started_at IS NOT NULL
    `;
  });

  const hookInStore = Effect.fn("SubscriptionStore.hook")((key: string) =>
    sql`
      SELECT event, arguments, hook_id AS id, cursor, hook_secret AS sealed,
        ${millisOf(sql, "hook_until")} AS "refreshBefore"
      FROM subscriptions WHERE hook_key = ${uuid(key)} AND state = 'active' AND hook_secret IS NOT NULL
    `.pipe(
      hooksApart,
      Effect.flatMap(({ fitting: [hook], broken }) =>
        broken.length > 0 ? new RowBroken({ table: "subscriptions", id: key }) : Effect.succeed(hook),
      ),
    ),
  );

  const putHook = Effect.fn("SubscriptionStore.putHook")(function* (
    key: string,
    { sealed, id, cursor }: Pick<Hook, "sealed" | "id" | "cursor">,
  ) {
    yield* sql`
      UPDATE subscriptions SET hook_secret = ${sealed}, hook_id = ${id}, hook_until = NULL, cursor = ${cursor}
      WHERE hook_key = ${uuid(key)} AND state = 'active'
    `;
  });

  const dropHook: SubscriptionStore["Service"]["dropHook"] = Effect.fn("SubscriptionStore.dropHook")(function* (id) {
    yield* sql`UPDATE subscriptions SET hook_secret = NULL, hook_id = NULL, hook_until = NULL WHERE id = ${id}`;
  });

  const changeHook = Effect.fn("SubscriptionStore.changeHook")(function* (
    key: string,
    { id, cursor, refreshBefore }: Partial<Pick<Hook, "id" | "cursor" | "refreshBefore">>,
  ) {
    const set = [
      ...(id === undefined ? [] : [sql`hook_id = ${id}`]),
      ...(cursor === undefined ? [] : [sql`cursor = ${cursor}`]),
      ...(refreshBefore === undefined ? [] : [sql`hook_until = ${timeOf(refreshBefore)}`]),
    ];
    if (set.length > 0) {
      yield* sql`UPDATE subscriptions SET ${sql.csv(set)} WHERE hook_key = ${uuid(key)}`;
    }
  });

  return SubscriptionStore.of({
    all,
    recent,
    shown: shownInStore,
    kept: keptInStore,
    get,
    lockProject,
    ofHook,
    isSettled,
    madeBy,
    like,
    add,
    remove,
    change,
    setStarted,
    isActive,
    setCursor,
    count,
    end,
    setFailing,
    setReached,
    hook: hookInStore,
    putHook,
    dropHook,
    changeHook,
  });
});

export const SubscriptionStoreLive = Layer.effect(SubscriptionStore, makeSubscriptionStore());
