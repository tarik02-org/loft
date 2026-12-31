// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { FolderStore } from "../src/folders/FolderStore.ts";
import { FolderStoreLive } from "../src/folders/FolderStoreLive.ts";
import { ToldFolderStoreLive } from "../src/folders/ToldFolderStoreLive.ts";
import { CheckoutStoreLive } from "../src/repositories/CheckoutStoreLive.ts";
import { atOnce } from "./support/atOnce.ts";
import { FolderGround, folderStoresContract, projectHere } from "./support/contracts/folderStores.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asEnvironments = rows(Schema.Struct({ id: EnvironmentId }));
const asZones = rows(Schema.Struct({ id: ZoneId }));
const asProjects = rows(Schema.Struct({ id: ProjectId }));
const asThreads = rows(Schema.Struct({ id: ThreadId }));
/** The ID of the one that was written. */
const idOf = <Id, E, R>(written: Effect.Effect<ReadonlyArray<{ readonly id: Id }>, E, R>) =>
  Effect.map(inserted(written), ({ id }) => id);

const Ground = Layer.effect(
  FolderGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    environment: sql`
      INSERT INTO environments (name, target) VALUES (gen_random_uuid(), '{"_tag":"Local"}') RETURNING id::text
    `.pipe(asEnvironments, idOf, query),
    zone: Effect.flatMap(now, (time) =>
      sql`INSERT INTO zones (name, created_at) VALUES (gen_random_uuid(), ${time}) RETURNING id::text`.pipe(
        asZones,
        idOf,
        query,
      ),
    ),
    project: Effect.fnUntraced(function* ({ environmentIds, zoneId, parentId = null }) {
      const time = yield* now;
      const id = yield* sql`
        INSERT INTO projects (zone_id, parent_id, created_at, touched_at) VALUES (
          coalesce(${zoneId ?? null}::uuid, (SELECT id FROM zones WHERE is_usual)), ${parentId}, ${time}, ${time}
        ) RETURNING id::text
      `.pipe(asProjects, idOf, query);
      for (const environmentId of environmentIds) {
        yield* query(
          sql`INSERT INTO project_environments (project_id, environment_id) VALUES (${id}, ${environmentId})`,
        );
      }
      return id;
    }),
    thread: (id) =>
      Effect.flatMap(now, (time) =>
        sql`
          INSERT INTO threads (project_id, title, model, created_at, updated_at) VALUES (${id}, 'Tides', 'demo/echo', ${time}, ${time}) RETURNING id::text
        `.pipe(asThreads, idOf, query),
      ),
  })),
);
const Stored = Layer.mergeAll(FolderStoreLive, ToldFolderStoreLive, CheckoutStoreLive, Ground).pipe(
  Layer.provideMerge(Layer.merge(MigratedDatabase, NodeCrypto.layer)),
);
folderStoresContract(Stored);

layer(Stored)("the table of folders", (it) => {
  it.effect("has whoever changes those of a project see what the one before them did", () =>
    Effect.gen(function* () {
      const [store, sql] = [yield* FolderStore, yield* SqlClient.SqlClient];
      const { projectId, environmentId } = yield* projectHere;
      const folder = { environmentId, path: "/a", remote: null, isRepository: false };
      const id = yield* store.put(projectId, folder, "agent");
      const inTurn = Effect.andThen(store.turn(projectId), store.get(id));
      const [, seen] = yield* atOnce(
        Effect.andThen(store.turn(projectId), store.hide(id)),
        sql.withTransaction(inTurn),
        "projects",
      );
      expect(seen).toMatchObject({ isHidden: true });
    }),
  );
});
