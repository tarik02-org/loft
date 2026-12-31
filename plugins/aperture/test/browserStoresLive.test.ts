// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { BrowserStoreLive } from "../src/server/BrowserStoreLive.ts";
import { migrations } from "../src/server/migrations.ts";
import { PortStoreLive } from "../src/server/PortStoreLive.ts";
import { ServerStoreLive } from "../src/server/ServerStoreLive.ts";
import { TabStoreLive } from "../src/server/TabStoreLive.ts";
import { WayStoreLive } from "../src/server/WayStoreLive.ts";
import { BrowserGround, browserStoresContract } from "./browserStoresContract.ts";

const asProjects = rows(Schema.Struct({ id: ProjectId }));
const asZones = rows(Schema.Struct({ id: ZoneId }));
const asEnvironments = rows(Schema.Struct({ id: EnvironmentId }));

/** The tables of the plugin, and what it takes of those of Loft. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE TABLE environments (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE TABLE zones (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_aperture`;
    yield* migrations["0001_Tables"];
  }),
);
/** All times in the tables that anything goes by, as nothing moves the clock of the database. */
const TIMES = {
  browsers: ["used_at", "created_at", "tunnel_until"],
  tabs: ["closed_at"],
};
const Ground = Layer.effect(
  BrowserGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    project: sql`INSERT INTO projects DEFAULT VALUES RETURNING id::text`.pipe(
      asProjects,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
    removeProject: (id) => Effect.asVoid(query(sql`DELETE FROM projects WHERE id = ${id}`)),
    environment: sql`INSERT INTO environments DEFAULT VALUES RETURNING id::text`.pipe(
      asEnvironments,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
    zone: sql`INSERT INTO zones DEFAULT VALUES RETURNING id::text`.pipe(
      asZones,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
    passes: (time) =>
      Effect.forEach(
        Object.entries(TIMES),
        ([table, columns]) =>
          Effect.forEach(
            columns,
            (column) => sql`
              UPDATE ${sql(`plugin_aperture.${table}`)}
              SET ${sql(column)} = ${sql(column)} - make_interval(secs => ${Duration.toSeconds(time)}::float8)
            `,
          ),
        { discard: true },
      ).pipe(query),
  })),
);
const Stores = Layer.mergeAll(
  ServerStoreLive,
  BrowserStoreLive,
  TabStoreLive,
  PortStoreLive,
  WayStoreLive,
  Ground,
).pipe(Layer.provideMerge(Tables), Layer.provideMerge(DatabaseTest));

browserStoresContract(Stores);
