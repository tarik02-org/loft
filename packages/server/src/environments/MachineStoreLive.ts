import { apart, makeFitting, millisOf, RowBroken, rows, uuid } from "@loft/database/Store";
import { databaseNow, now, timeOf } from "@loft/database/time";
import { CallId, outermost } from "@loft/domain/CallId";
import { EnvironmentId } from "@loft/domain/Environment";
import { MachineSpec, ProviderId, TemplateId } from "@loft/domain/Template";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { StorageId } from "@loft/domain/Storage";
import { ENVIRONMENT_ZONES } from "../catalog/zonedTables.ts";
import { zonesOf } from "@loft/database/zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { jsonOfMark } from "../history/Mark.ts";
import { LeftCheckout } from "./LeftCheckout.ts";
import { Archive } from "./MachineArchive.ts";
import { MakingRoom } from "./MakingRoom.ts";
import { Creation, MachineRecord, MachineStore, MachineWait, Queued, Renewing } from "./MachineStore.ts";
import type { MachineChange, AddMachine, Decide, MachineCall } from "./MachineStore.ts";

const COUNT_LOCK = "loft-machines";

const asRecords = rows(MachineRecord);
const asWaits = rows(
  Schema.Struct({ ...MachineWait.fields, callId: Schema.NullOr(CallId), templateId: Schema.NullOr(TemplateId) }),
);
const asCreations = rows(Creation);
const recordsApart = apart(MachineRecord);
const RoomRow = Schema.Struct({ provider: ProviderId, state: MakingRoom });
const asIds = rows(Schema.Struct({ id: EnvironmentId }));
const encodeArchive = Schema.encodeEffect(Schema.fromJsonString(Archive));
const encodeCheckouts = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(LeftCheckout)));
const encodeRenewing = Schema.encodeEffect(Schema.fromJsonString(Renewing));
const encodeQueued = Schema.encodeEffect(Schema.fromJsonString(Queued));
const encodeRoom = Schema.encodeEffect(Schema.fromJsonString(MakingRoom));
const encodeSpec = Schema.encodeEffect(Schema.fromJsonString(MachineSpec));

/** The columns of what can be changed, and is written as it is. */
const COLUMNS = {
  state: "state",
  wanted: "wanted",
  leaving: "leaving",
  ref: "ref",
  keepsPrograms: "keeps_programs",
  problem: "problem",
  attempts: "attempts",
  kept: "kept",
  askedBy: "asked_by",
  archivedEarly: "archived_early",
} as const satisfies {
  readonly [
    Name in Exclude<
      keyof MachineChange,
      | "archive"
      | "checkouts"
      | "spec"
      | "fromTemplate"
      | "renewing"
      | "queued"
      | "tryAt"
      | "heldUntil"
      | "since"
      | "lastActiveAt"
    >
  ]: string;
};

export const makeMachineStore = Effect.fn("makeMachineStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const makeFor = yield* makeFitting();
  const fitting = makeFor("machines", MachineRecord);
  const fittingRooms = makeFor("making_room", RoomRow, "provider");

  const records = (condition: Statement.Fragment, locking: Statement.Fragment = sql``) =>
    sql`
      SELECT m.environment_id::text AS id, e.name, m.spec, m.from_template AS "fromTemplate", m.renewing, m.ref, m.project_id::text AS "projectId", m.kept, m.state,
        m.wanted, m.leaving, m.keeps_programs AS "keepsPrograms", m.problem, m.attempts, m.archive, m.checkouts, m.queued, m.asked_by::text AS "askedBy", m.archived_early AS "archivedEarly",
        ${millisOf(sql, "m.since")} AS since, ${millisOf(sql, "m.last_active_at")} AS "lastActiveAt",
        ${millisOf(sql, "m.held_until")} AS "heldUntil", ${millisOf(sql, "m.away_since")} AS "awaySince",
        ${millisOf(sql, "m.try_at")} AS "tryAt", ${zonesOf(sql, ENVIRONMENT_ZONES, "e")} AS zones
      FROM machines m JOIN environments e ON e.id = m.environment_id
      WHERE ${condition} ORDER BY m.created_at, e.name ${locking}
    `;

  const specAsJson = (spec: MachineSpec) =>
    Effect.map(Effect.orDie(encodeSpec(spec)), (json) => sql`${json}::text::jsonb`);

  const assignments = Effect.fnUntraced(function* (change: MachineChange) {
    const time = yield* now;
    const {
      archive,
      checkouts,
      spec,
      fromTemplate,
      renewing,
      queued,
      tryAt,
      heldUntil,
      since,
      lastActiveAt,
      ...others
    } = change;
    const json = archive === undefined || archive === null ? null : yield* Effect.orDie(encodeArchive(archive));
    return [
      ...Record.toEntries(COLUMNS).flatMap(([name, column]) =>
        others[name] === undefined ? [] : [sql`${sql(column)} = ${others[name]}`],
      ),
      ...(archive === undefined ? [] : [sql`archive = ${json}::text::jsonb`]),
      ...(checkouts === undefined
        ? []
        : [
            sql`checkouts = ${checkouts === null ? null : yield* Effect.orDie(encodeCheckouts(checkouts))}::text::jsonb`,
          ]),
      ...(spec === undefined ? [] : [sql`spec = ${yield* specAsJson(spec)}`]),
      ...(fromTemplate === undefined ? [] : [sql`from_template = ${yield* specAsJson(fromTemplate)}`]),
      ...(renewing === undefined
        ? []
        : [sql`renewing = ${renewing === null ? null : yield* Effect.orDie(encodeRenewing(renewing))}::text::jsonb`]),
      ...(queued === undefined
        ? []
        : [sql`queued = ${queued === null ? null : yield* Effect.orDie(encodeQueued(queued))}::text::jsonb`]),
      ...(tryAt === undefined ? [] : [sql`try_at = ${timeOf(tryAt)}`]),
      ...(heldUntil === undefined ? [] : [sql`held_until = ${timeOf(heldUntil)}`]),
      ...(since === undefined ? [] : [sql`since = ${time}`]),
      ...(lastActiveAt === undefined ? [] : [sql`last_active_at = ${time}`]),
    ];
  });

  const rooms = (condition: Statement.Fragment, locking: Statement.Fragment = sql``) =>
    fittingRooms(sql`SELECT provider, state FROM making_room WHERE ${condition} ORDER BY provider ${locking}`).pipe(
      Effect.map((found) => found.map(({ state }) => state)),
    );

  const allInStore = asRecords(records(sql`true`));
  const alive = fitting(records(sql`m.state <> 'deleted'`));

  const get = Effect.fn("MachineStore.get")((id: EnvironmentId) =>
    Effect.flatMap(recordsApart(records(sql`m.environment_id = ${uuid(id)}`)), ({ fitting: [record], broken }) =>
      broken.length > 0 ? new RowBroken({ table: "machines", id }) : Effect.succeed(record),
    ),
  );

  const changeInStore = Effect.fn("MachineStore.change")(function* (id: EnvironmentId, decide: Decide) {
    const [before] = yield* asRecords(
      records(sql`m.environment_id = ${uuid(id)} AND m.state <> 'deleted'`, sql`FOR UPDATE OF m`),
    );
    const change = before === undefined ? undefined : decide(before);
    if (change !== undefined) {
      yield* sql`UPDATE machines SET ${sql.csv(yield* assignments(change))} WHERE environment_id = ${id}`;
    }
    return change;
  }, sql.withTransaction);

  const add = Effect.fn("MachineStore.add")(function* ({ id, spec, projectId, kept, by }: AddMachine) {
    const time = yield* now;
    const json = yield* specAsJson(spec);
    yield* sql`
      INSERT INTO machines (
        environment_id, spec, from_template, project_id, made_by, call_id, kept, created_at, since, last_active_at
      ) VALUES (
        ${id}, ${json}, ${json}, ${projectId}, ${by?.threadId ?? null},
        ${by?.callId ?? null}, ${kept}, ${time}, ${time}, ${time}
      )
    `;
  });

  const madeBy = Effect.fn("MachineStore.madeBy")(({ threadId, callId }: MachineCall) =>
    sql`
      SELECT environment_id::text AS id FROM machines WHERE made_by = ${uuid(threadId)} AND call_id = ${callId}
    `.pipe(
      asIds,
      Effect.map(([machine]) => machine?.id),
    ),
  );

  const hadDeleted = Effect.fn("MachineStore.hadDeleted")(function* (projectId: ProjectId, name: string) {
    const found = yield* sql`
      SELECT 1 FROM machines m JOIN environments e ON e.id = m.environment_id
      WHERE m.project_id = ${projectId} AND e.name = ${name} AND m.state = 'deleted'
    `;
    return found.length > 0;
  });

  const lockCount = Effect.asVoid(sql`SELECT pg_advisory_xact_lock(hashtext(${COUNT_LOCK}))`);

  const notePresent = Effect.fn("MachineStore.notePresent")(function* (providers: ReadonlyArray<ProviderId>) {
    const time = yield* now;
    const isThere = sql`spec->>'provider' = ANY(${providers}::text[])`;
    yield* sql`
      UPDATE machines SET away_since = ${time} WHERE away_since IS NULL AND state <> 'deleted' AND NOT ${isThere}
    `;
    yield* sql`
      UPDATE machines SET since = since + (${time} - away_since), away_since = NULL,
        last_active_at = LEAST(${time}, last_active_at + (${time} - away_since))
      WHERE away_since IS NOT NULL AND ${isThere}
    `;
  }, sql.withTransaction);

  const creation = Effect.fn("MachineStore.creation")(({ threadId, callId }: MachineCall) =>
    sql`
      SELECT template_id::text AS "templateId", provider FROM machine_creations
      WHERE thread_id = ${threadId} AND call_id = ${callId}
    `.pipe(
      asCreations,
      Effect.map(([one]) => one),
    ),
  );

  const queueCreation = Effect.fn("MachineStore.queueCreation")(function* (
    { threadId, callId }: MachineCall,
    { templateId, provider }: Creation,
  ) {
    yield* sql`
      INSERT INTO machine_creations (thread_id, call_id, left_id, template_id, provider, since)
      VALUES (${threadId}, ${callId}, ${outermost(callId)}, ${templateId}, ${provider}, ${yield* now})
      ON CONFLICT (thread_id, call_id) DO NOTHING
    `;
  });

  const endCreation = Effect.fn("MachineStore.endCreation")(({ threadId, callId }: MachineCall) =>
    Effect.asVoid(sql`
      DELETE FROM machine_creations WHERE thread_id = ${threadId} AND call_id = ${callId}
    `),
  );

  const waits = asWaits(sql`
    SELECT thread_id::text AS "threadId", call_id AS "callId", environment_id::text AS "environmentId",
      project_id::text AS "projectId", provider, template_id::text AS "templateId", ceiling, ${millisOf(sql, "since")} AS since, ${millisOf(sql, "told_at")} AS "toldAt"
    FROM (
      SELECT thread_id, NULL AS call_id, environment_id, project_id, provider, NULL::uuid AS template_id, ceiling, since, told_at FROM machine_waits
      UNION ALL
      SELECT c.thread_id, c.call_id, NULL, t.project_id, c.provider, c.template_id, NULL, c.since, NULL
      FROM machine_creations c JOIN threads t ON t.id = c.thread_id
      JOIN left_calls l ON l.thread_id = c.thread_id AND l.call_id = c.left_id
      WHERE l.outcome IS NULL AND NOT EXISTS (
        SELECT FROM machines m WHERE m.made_by = c.thread_id AND m.call_id = c.call_id
      )
    ) w ORDER BY w.since, w.thread_id, w.call_id
  `).pipe(
    Effect.map((all) =>
      all.map(({ callId, templateId, ...wait }) => ({
        ...wait,
        ...(callId === null ? {} : { callId }),
        ...(templateId === null ? {} : { templateId }),
      })),
    ),
  );

  const wait = Effect.fn("MachineStore.wait")(function* ({
    threadId,
    environmentId,
    projectId,
    provider,
    ceiling,
  }: Omit<MachineWait, "since" | "toldAt">) {
    yield* sql`
      INSERT INTO machine_waits (thread_id, environment_id, project_id, provider, ceiling, since) VALUES (
        ${threadId}, ${environmentId}, ${projectId}, ${provider}, ${yield* jsonOfMark(ceiling)}::text::jsonb, ${yield* now}
      ) ON CONFLICT (thread_id) DO UPDATE SET
        environment_id = excluded.environment_id, project_id = excluded.project_id, provider = excluded.provider,
        ceiling = excluded.ceiling, told_at = NULL
    `;
  });

  const noteTold = Effect.fn("MachineStore.noteTold")(function* (id: ThreadId) {
    yield* sql`UPDATE machine_waits SET told_at = ${yield* now} WHERE thread_id = ${id}`;
  });

  const endWait = Effect.fn("MachineStore.endWait")((id: ThreadId) =>
    Effect.asVoid(sql`DELETE FROM machine_waits WHERE thread_id = ${id}`),
  );

  const roomsInStore = rooms(sql`true`);

  const changeRoom = Effect.fn("MachineStore.changeRoom")(function* (
    provider: ProviderId,
    decide: (now: MakingRoom | undefined) => MakingRoom | undefined,
  ) {
    const [before] = yield* rooms(sql`provider = ${provider}`, sql`FOR UPDATE`);
    const room = decide(before);
    if (room !== undefined) {
      const json = sql`${yield* Effect.orDie(encodeRoom(room))}::text::jsonb`;
      yield* sql`
        INSERT INTO making_room (provider, state) VALUES (${provider}, ${json})
        ON CONFLICT (provider) DO UPDATE SET state = excluded.state
      `;
    }
  }, sql.withTransaction);

  const archivedIn = Effect.fn("MachineStore.archivedIn")((storage: StorageId) =>
    Effect.map(asIds(sql`SELECT environment_id::text AS id FROM machines WHERE archive_in = ${uuid(storage)}`), (all) =>
      all.map(({ id }) => id),
    ),
  );

  const archivesStrewn = Effect.map(
    asIds(sql`
      SELECT environment_id::text AS id FROM machines m WHERE archive_also_in IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM storages s
        WHERE s.id = m.archive_in AND s.moves_to = m.archive_also_in AND s.move_problem IS NULL
      )
    `),
    (all) => all.map(({ id }) => id),
  );

  const claim = Effect.fn("MachineStore.claim")(function* (id: EnvironmentId, worker: string, seconds: number) {
    const taken = yield* sql`
      UPDATE machines SET worker = ${worker}, worker_until = ${databaseNow} + make_interval(secs => ${seconds})
      WHERE environment_id = ${id} AND (worker = ${worker} OR worker IS NULL OR worker_until < ${databaseNow})
      RETURNING environment_id
    `;
    return taken.length > 0;
  });

  const release = Effect.fn("MachineStore.release")(function* (id: EnvironmentId, worker: string) {
    yield* sql`UPDATE machines SET worker = NULL WHERE environment_id = ${id} AND worker = ${worker}`;
  });

  return MachineStore.of({
    all: allInStore,
    alive,
    get,
    change: changeInStore,
    add,
    madeBy,
    hadDeleted,
    lockCount,
    notePresent,
    creation,
    queueCreation,
    endCreation,
    waits,
    wait,
    noteTold,
    endWait,
    rooms: roomsInStore,
    changeRoom,
    archivedIn,
    archivesStrewn,
    claim,
    release,
  });
});

export const MachineStoreLive = Layer.effect(MachineStore, makeMachineStore());
