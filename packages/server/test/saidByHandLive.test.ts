// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { SaidByHand } from "../src/access/SaidByHand.ts";
import { makeSaidByHand } from "../src/access/SaidByHandLive.ts";
import { MarkStore } from "../src/history/MarkStore.ts";
import { WorkGround, saidByHandContract } from "./support/contracts/saidByHand.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const [asZones, asProjects, asThreads] = [
  rows(Schema.Struct({ id: ZoneId })),
  rows(Schema.Struct({ id: ProjectId })),
  rows(Schema.Struct({ id: ThreadId })),
];
const idOf = <Id>(row: { readonly id: Id }) => row.id;
/** At which turn the agent of a thread is, which another store knows. */
const turns = new Map<ThreadId, string>();
const begin = (id: ThreadId) => {
  turns.set(id, crypto.randomUUID());
};

type Inside = NonNullable<Parameters<WorkGround["Service"]["project"]>[0]>;
type Begun = NonNullable<Parameters<WorkGround["Service"]["thread"]>[1]>;

const Ground = Layer.effect(
  WorkGround,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return WorkGround.of({
      zone: Effect.flatMap(now, (time) =>
        sql`INSERT INTO zones (name, created_at) VALUES (gen_random_uuid()::text, ${time}) RETURNING id::text`.pipe(
          asZones,
          inserted,
          Effect.map(idOf),
          query,
        ),
      ),
      project: ({ zoneId, parentId }: Inside = {}) =>
        Effect.flatMap(now, (time) =>
          sql`
            INSERT INTO projects (zone_id, parent_id, created_at, touched_at) VALUES (
              coalesce(${zoneId ?? null}::uuid, (SELECT id FROM zones WHERE is_usual)), ${parentId ?? null}, ${time}, ${time}
            ) RETURNING id::text
          `.pipe(asProjects, inserted, Effect.map(idOf), query),
        ),
      thread: (projectId, { parentId, isAtWork = false }: Begun = {}) =>
        Effect.flatMap(now, (time) =>
          sql`
            INSERT INTO threads (project_id, title, model, parent_id, parent_call_id, created_at, updated_at)
            VALUES (
              ${projectId}, 'Tides', 'demo/echo', ${parentId ?? null},
              CASE WHEN ${parentId ?? null}::uuid IS NOT NULL THEN gen_random_uuid()::text END, ${time}, ${time}
            ) RETURNING id::text
          `.pipe(
            asThreads,
            inserted,
            Effect.map(({ id }) => {
              if (isAtWork) {
                begin(id);
              }
              return id;
            }),
            query,
          ),
        ),
      nextTurn: (id) =>
        Effect.sync(() => {
          begin(id);
        }),
      now: Clock.currentTimeMillis,
    });
  }),
);

saidByHandContract(
  Layer.merge(
    Layer.effect(SaidByHand, makeSaidByHand()).pipe(
      Layer.provide(Layer.mock(MarkStore, { turnOf: ({ threadId }) => Effect.sync(() => turns.get(threadId)) })),
    ),
    Ground,
  ).pipe(Layer.provideMerge(MigratedDatabase)),
);
