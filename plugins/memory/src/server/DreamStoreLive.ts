import { makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { DreamPlan, DreamWork } from "../Dream.ts";
import { MemoryScope, scopeKey } from "../Memory.ts";
import { DreamStore, PlaceDream, StoredPlan } from "./DreamStore.ts";

const asPlan = rows(StoredPlan);
const asThreads = rows(Schema.Struct({ threadId: Schema.NullOr(ThreadId) }));
const encodeScope = Schema.encodeEffect(Schema.fromJsonString(MemoryScope));
const encodeWork = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(DreamWork)));
const encodePlan = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(DreamPlan)));

export const makeDreamStore = Effect.fn("makeDreamStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("plugin_memory.dreams", PlaceDream, "place");

  const plan = (locking: Statement.Fragment) =>
    sql`
      SELECT plan, ${millisOf(sql, "next_at")} AS "nextAt", ${millisOf(sql, "last_at")} AS "lastAt"
      FROM plugin_memory.dream_plan ${locking}
    `.pipe(asPlan, inserted);

  const all = sql`
    SELECT place, scope, state, work, thread_id::text AS "threadId", project_id::text AS "projectId",
      ${millisOf(sql, "began_at")} AS "beganAt", problem
    FROM plugin_memory.dreams ORDER BY place
  `.pipe(fitting);

  const planInStore = plan(sql``);

  const lockPlan = plan(sql`FOR UPDATE`);

  const setPlan = Effect.fn("DreamStore.setPlan")(function* (next: DreamPlan | null, nextAt: number | null) {
    yield* sql`
      UPDATE plugin_memory.dream_plan SET plan = nullif(${yield* Effect.orDie(encodePlan(next))}::text::jsonb, 'null'),
        next_at = ${timeOf(nextAt)}
    `;
  });

  const noteLast = Effect.flatMap(now, (time) =>
    Effect.asVoid(sql`UPDATE plugin_memory.dream_plan SET last_at = ${time}`),
  );

  const want = Effect.fn("DreamStore.want")(function* (scopes: ReadonlyArray<MemoryScope>, work: DreamWork | null) {
    const chosen = yield* Effect.orDie(encodeWork(work));
    for (const scope of scopes) {
      yield* sql`
        INSERT INTO plugin_memory.dreams (place, scope, state, work) VALUES (
          ${scopeKey(scope)}, ${yield* Effect.orDie(encodeScope(scope))}::text::jsonb, 'Waiting',
          nullif(${chosen}::text::jsonb, 'null')
        ) ON CONFLICT (place) DO UPDATE SET state = 'Waiting', work = excluded.work, problem = NULL
      `;
    }
  });

  const begin: DreamStore["Service"]["begin"] = Effect.fn("DreamStore.begin")(function* (
    place,
    { threadId, projectId },
  ) {
    yield* sql`
      UPDATE plugin_memory.dreams SET state = 'Working', thread_id = ${threadId}, project_id = ${projectId},
        began_at = ${yield* now}, work = NULL WHERE place = ${place}
    `;
  });

  const end = Effect.fn("DreamStore.end")(function* (place: string) {
    yield* sql`UPDATE plugin_memory.dreams SET state = 'Done' WHERE place = ${place}`;
  });

  const fail = Effect.fn("DreamStore.fail")(function* (place: string, problem: string) {
    yield* sql`UPDATE plugin_memory.dreams SET state = 'Failed', problem = ${problem} WHERE place = ${place}`;
  });

  const noteBegun: DreamStore["Service"]["noteBegun"] = Effect.fn("DreamStore.noteBegun")(function* (
    scopes,
    { threadId, newId = null },
  ) {
    const time = yield* now;
    for (const scope of scopes) {
      yield* sql`
        INSERT INTO plugin_memory.dreams (place, scope, state, thread_id, began_at, asked_as) VALUES (
          ${scopeKey(scope)}, ${yield* Effect.orDie(encodeScope(scope))}::text::jsonb, 'Done', ${threadId}, ${time},
          ${newId}
        ) ON CONFLICT (place) DO UPDATE SET state = 'Done', thread_id = excluded.thread_id,
          began_at = excluded.began_at, asked_as = excluded.asked_as, problem = NULL
      `;
    }
  });

  const begunBy = Effect.fn("DreamStore.begunBy")((newId: string) =>
    sql`
      SELECT thread_id::text AS "threadId" FROM plugin_memory.dreams WHERE asked_as = ${uuid(newId)} LIMIT 1
    `.pipe(
      asThreads,
      Effect.map(([found]) => found?.threadId ?? undefined),
    ),
  );

  return DreamStore.of({
    all,
    plan: planInStore,
    lockPlan,
    setPlan,
    noteLast,
    want,
    begin,
    end,
    fail,
    noteBegun,
    begunBy,
  });
});

export const DreamStoreLive = Layer.effect(DreamStore, makeDreamStore());
