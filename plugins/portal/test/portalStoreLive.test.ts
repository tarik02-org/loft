// @module-tag database
import { expect, layer } from "@effect/vitest";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { CraftId } from "@loft/plugin-crafts/contract/CraftId";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { migrations } from "../src/server/migrations.ts";
import { PortalStore } from "../src/server/PortalStore.ts";
import { PortalStoreLive } from "../src/server/PortalStoreLive.ts";
import { PortalGround, portalIn, portalStoreContract } from "./portalStoreContract.ts";

const asPlaces = rows(Schema.Struct({ projectId: ProjectId, environmentId: EnvironmentId }));

/** The tables of the plugin, and what it takes of those of Loft. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE TABLE environments (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_portal`;
    yield* migrations["0001_Tables"];
  }),
);
const Ground = Layer.effect(
  PortalGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    place: sql`
      WITH p AS (INSERT INTO projects DEFAULT VALUES RETURNING id), e AS (INSERT INTO environments DEFAULT VALUES RETURNING id)
      SELECT p.id::text AS "projectId", e.id::text AS "environmentId" FROM p, e
    `.pipe(asPlaces, inserted, query),
  })),
);
const Portals = Layer.merge(PortalStoreLive, Ground).pipe(Layer.provideMerge(Tables), Layer.provideMerge(DatabaseTest));

portalStoreContract(Portals);

layer(Portals)("the table of portals", (it) => {
  it.effect("loses those of a project or an environment that is gone, with their words", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { add, get, give, take } = yield* PortalStore;
      const [one, two] = [yield* portalIn(), yield* portalIn()];
      const craft = CraftId.make(crypto.randomUUID());
      const three = { ...(yield* portalIn()), target: { _tag: "Craft", craftId: craft } } as const;
      yield* add(one, 0);
      yield* add(two, 0);
      yield* add(three, 0);
      yield* give({ hash: "word", portalId: one.id, until: 1000 }, 0);
      yield* sql`DELETE FROM projects WHERE id = ${one.projectId}`;
      yield* sql`DELETE FROM projects WHERE id = ${three.projectId}`;
      yield* sql`DELETE FROM environments WHERE id = ${two.target._tag === "Port" ? two.target.environmentId : null}`;
      const left = yield* Effect.forEach([one, two, three], ({ id }) => get(id));
      expect(left).toEqual([undefined, undefined, undefined]);
      expect(yield* take({ hash: "word", portalId: one.id }, 0)).toBe(false);
    }),
  );
});
