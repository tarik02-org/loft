// @module-tag database
import { query } from "@loft/database/statements";
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { Belongings as BelongingsOpening } from "@loft/plugin/server/Belongings";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { previewMove } from "../src/actions/previewMove.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { PluginRegistry } from "../src/registry/PluginRegistry.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Projects } from "../src/projects/Projects.ts";
import { zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { projectIn } from "./support/threads.ts";

/** Keeps shells for projects, by the zones that they were found in. */
const shellsPlugin = ServerPlugin.make({
  id: "shells",
  name: "Shells",
  description: "",
  tables: {
    migrations: {
      "0001_Shells": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
            CREATE TABLE plugin_shells.shells (
              project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
              zone_id uuid REFERENCES zones (id)
            )
          `;
      }),
    },
  },
  layer: BelongingsOpening.addMade(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return {
        one: "shell",
        several: "shells",
        of: (ids) =>
          Effect.map(
            query(sql<{ projectId: string; zoneId: string; count: number }>`
              SELECT project_id::text AS "projectId", zone_id::text AS "zoneId", count(*)::int AS count
              FROM plugin_shells.shells WHERE project_id::text = ANY(${ids}::text[]) GROUP BY 1, 2
            `),
            (rows) =>
              rows.map(({ projectId, zoneId, count }) => ({
                projectId: ProjectId.make(projectId),
                zoneId: ZoneId.make(zoneId),
                count,
              })),
          ),
      };
    }),
  ),
});
/** Has a lamp in each project, which is a part of that. */
const lampsPlugin = ServerPlugin.make({
  id: "lamps",
  name: "Lamps",
  description: "",
  isOffAtFirst: true,
  layer: BelongingsOpening.addMade(
    Effect.succeed({
      one: "lamp",
      several: "lamps",
      of: (ids) => Effect.succeed(ids.map((projectId) => ({ projectId, zoneId: null, count: 1 }))),
    }),
  ),
});

const find = Effect.fnUntraced(function* (projectId: ProjectId, zoneId: ZoneId) {
  const sql = yield* SqlClient.SqlClient;
  yield* query(sql`INSERT INTO plugin_shells.shells VALUES (${projectId}::text::uuid, ${zoneId}::text::uuid)`);
});
const keptFor = (...ids: ReadonlyArray<ProjectId>) =>
  Effect.flatMap(PluginRegistry, ({ belongings: { of } }) => of(ids));
const turn = (isOn: boolean, id = "shells") =>
  Effect.flatMap(Plugins, (plugins) => Effect.orDie(plugins.turn(PluginId.make(id), isOn)));
const make = (name: string, zoneId: ZoneId, parentId: ProjectId | null = null) =>
  projectIn(zoneId, { name, settings: {}, parentId });
const shells = (count: number) => ({ count, one: "shell", several: "shells" });

layer(LoftTest({ plugins: [shellsPlugin, lampsPlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("leaves what a plugin keeps in the zone that a project goes away from", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const [here, there] = [yield* zone, yield* zone];
      const { id: projectId } = yield* projectIn(here.id, { name: "beach" });
      yield* find(projectId, here.id);
      yield* projects.enter(projectId, there.id);
      yield* find(projectId, there.id);
      expect(yield* keptFor(projectId)).toEqual(
        expect.arrayContaining([
          { projectId, zoneId: here.id, ...shells(1) },
          { projectId, zoneId: there.id, ...shells(1) },
        ]),
      );
    }),
  );

  it.effect("says before a move what comes, goes and stays behind", () =>
    Effect.gen(function* () {
      const [here, there] = [yield* zone, yield* zone];
      const [from, to] = [yield* make("from", here.id), yield* make("to", there.id)];
      const moved = yield* make("moved", here.id, from.id);
      const inside = yield* make("inside", here.id, moved.id);
      for (const { id, zoneId } of [from, to, to, moved, inside]) {
        yield* find(id, zoneId);
      }
      const { kept: previewed } = yield* previewMove(moved.id, to.id);
      const seen = {
        a: here.id,
        b: there.id,
        from: from.id,
        to: to.id,
        moved: moved.id,
        inside: inside.id,
        kept: previewed,
      };

      const { a, b, kept } = seen;
      expect(kept.comes).toEqual([{ projectId: seen.to, zoneId: b, ...shells(2) }]);
      expect(kept.goes).toEqual([{ projectId: seen.from, zoneId: a, ...shells(1) }]);
      expect(new Set(kept.stays.map(({ projectId }) => projectId))).toEqual(new Set([seen.moved, seen.inside]));
    }),
  );

  it.effect("removes what is kept with the project, and no zone that has any, also while the plugin is off", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const { id: zoneId } = yield* zone;
      const { id } = yield* projectIn(zoneId, { name: "beach" });
      yield* find(id, zoneId);
      yield* turn(false);
      const refused = yield* Effect.flip(catalog.removeZone(zoneId));
      yield* (yield* Projects).remove([id]);
      yield* catalog.removeZone(zoneId);
      yield* turn(true);
      const seen = { refused, kept: yield* keptFor(id) };
      expect(seen.refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "InUse" } });
      expect(seen.kept).toEqual([]);
    }),
  );

  it.effect("counts what is a part of a project, and says nothing of it as that moves", () =>
    Effect.gen(function* () {
      const [a, b] = [yield* zone, yield* zone];
      const [from, to] = [yield* make("from", a.id), yield* make("to", b.id)];
      const moved = yield* make("moved", a.id, from.id);
      const free = yield* projectIn(null, { name: "beach" });
      yield* turn(true, "lamps");
      const { kept } = yield* previewMove(moved.id, to.id);
      const all = yield* keptFor(free.id);
      yield* turn(false, "lamps");
      const seen = { free: free.id, kept, all };
      expect(seen.all).toEqual([{ projectId: seen.free, zoneId: null, count: 1, one: "lamp", several: "lamps" }]);
      expect(seen.kept).toEqual({ comes: [], goes: [], stays: [] });
    }),
  );
});
