// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { NotFound } from "@loft/domain/error";
import type { Settings } from "@loft/domain/Settings";
import type { SettingsChange } from "@loft/domain/SettingsChange";
import * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Catalog } from "../src/catalog/Catalog.ts";
import { Projects } from "../src/projects/Projects.ts";
import { atOnce } from "./support/atOnce.ts";
import { thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

interface Place {
  readonly change: (change: SettingsChange) => Effect.Effect<unknown, unknown>;
  readonly settings: Effect.Effect<Settings, unknown>;
}

/** One of each kind, with nothing to say yet. */
const places = Effect.gen(function* () {
  const catalog = yield* Catalog;
  const projects = yield* Projects;
  const { id: zoneId } = yield* zone;
  const { projectId } = yield* thread();
  const { id: presetId } = yield* catalog.createPreset({
    name: `Preset for ${zoneId}`,
    mode: "default",
    priority: 1,
    settings: {},
    holds: [],
  });

  return {
    everywhere: { change: catalog.changeSettings, settings: catalog.settings },
    preset: {
      change: (settings) => catalog.configurePreset(presetId, settings),
      settings: Effect.map(catalog.presets, (all) => all.find(({ id }) => id === presetId)?.settings ?? {}),
    },
    zone: {
      change: (settings) => catalog.updateZone(zoneId, { settings }),
      settings: Effect.map(catalog.zones, (all) => all.find(({ id }) => id === zoneId)?.settings ?? {}),
    },
    project: {
      change: (settings) => projects.configure(projectId, settings),
      settings: Effect.map(projects.get(projectId), ({ settings }) => settings),
    },
  } satisfies Record<string, Place>;
});

const MODEL = ModelId.make("demo/echo");
const NOTHING: SettingsChange = { model: null, settleAfterDays: null };

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("enforces an ancestor preset without overwriting local settings", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const projects = yield* Projects;
      const parent = yield* projects.make({ name: "Parent", parentId: null, zoneId: (yield* zone).id, settings: {} });
      const local = { plugins: { notes: true }, eventWakesPerMinute: 17 };
      const child = yield* projects.make({ name: "Child", parentId: parent.id, settings: local });
      const input = {
        name: "Safety",
        priority: 10,
        mode: "enforced",
        holds: [{ _tag: "Project", projectId: parent.id }],
        settings: { plugins: { notes: false }, eventWakesPerMinute: 4 },
      } as const;
      const { id } = yield* catalog.createPreset(input);
      const { settings } = yield* projects.equipped(child.id);
      expect(settings.plugins.get("notes")).toMatchObject({
        value: false,
        source: { kind: "preset", id, enforced: true },
      });
      expect(settings.eventWakesPerMinute?.value).toBe(4);

      yield* projects.configure(child.id, { plugins: { mail: true } });
      expect((yield* projects.settingsIn(child.id)).plugins.get("notes")?.value).toBe(false);
      expect((yield* projects.get(child.id)).settings).toMatchObject(local);
      yield* catalog.updatePreset(id, { ...input, mode: "default" });
      expect((yield* projects.settingsIn(child.id)).plugins.get("notes")?.value).toBe(true);
      yield* catalog.updatePreset(id, { ...input, holds: [] });
      expect((yield* projects.settingsIn(child.id)).eventWakesPerMinute?.value).toBe(17);
      yield* catalog.removePreset(id);
    }),
  );

  it.effect("reads old place rows without global fields, preserving global settings on unrelated changes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const catalog = yield* Catalog;
      const projects = yield* Projects;
      const { id: zoneId } = yield* zone;
      const parent = yield* projects.make({
        name: "Site",
        zoneId,
        parentId: null,
        settings: { panels: { isQuiet: true } },
      });
      const child = yield* projects.make({ name: "Page", parentId: parent.id, settings: {} });
      const legacy = JSON.stringify({ files: { keepDays: 3 }, updates: { kinds: {} } });
      yield* sql`UPDATE zones SET settings = ${legacy}::jsonb WHERE id = ${zoneId}`;
      yield* sql`UPDATE projects SET settings = settings || ${legacy}::jsonb WHERE id = ${parent.id}`;
      expect((yield* catalog.zones).find(({ id }) => id === zoneId)?.settings).toEqual({});
      expect((yield* projects.get(parent.id)).settings).toEqual({ panels: { isQuiet: true } });

      yield* catalog.changeSettings({ files: { keepDays: 7 }, updates: { kinds: { boats: "itself" } } });
      yield* catalog.changeSettings({ view: { look: "full" } });
      yield* catalog.updateZone(zoneId, {
        settings: { view: { look: "calm" }, glance: { order: [], hidden: ["cost"] } },
      });
      yield* projects.configure(child.id, { view: { look: "normal" } });
      const resolved = yield* projects.settingsIn(child.id);
      expect(resolved.panels).toMatchObject({ source: { id: parent.id }, value: { isQuiet: true } });
      expect(resolved.glance).toMatchObject({ source: { id: zoneId }, value: { hidden: ["cost"] } });
      expect(resolved.view).toMatchObject({ source: { id: child.id }, value: { look: "normal" } });
      yield* projects.configure(child.id, { view: null });
      expect((yield* projects.settingsIn(child.id)).view?.value).toEqual({ look: "calm" });
      expect(yield* catalog.settings).toMatchObject({
        files: { keepDays: 7 },
        updates: { kinds: { boats: "itself" } },
        view: { look: "full" },
      });
      yield* catalog.changeSettings({ files: { keepDays: null }, updates: { kinds: null }, view: null });
    }),
  );

  it.effect("changes what is said of one setting, and keeps the rest", () =>
    Effect.gen(function* () {
      const seen = yield* Effect.forEach(
        Object.entries(yield* places),
        ([name, { change, settings }]: [string, Place]) =>
          Effect.gen(function* () {
            yield* change({ model: MODEL, effort: "low", settleAfterDays: 3 });
            yield* change({ settleAfterDays: null });
            const { effort, settleAfterDays } = yield* settings;
            yield* change(NOTHING);
            return [name, { effort, settleAfterDays }] as const;
          }),
      );
      const each = { effort: "low", settleAfterDays: undefined };
      expect(Object.fromEntries(seen)).toEqual({ everywhere: each, preset: each, zone: each, project: each });
    }),
  );

  it.effect("leaves the name of a place alone unless it is spoken of", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const { id, name } = yield* zone;
      const changed = yield* catalog.updateZone(id, { settings: { effort: "low" } });
      const renamed = yield* catalog.updateZone(id, { name: `${name}, again` });
      yield* catalog.removeZone(id);
      const gone = yield* Effect.flip(catalog.updateZone(id, {}));
      expect(changed).toMatchObject({ name, settings: { effort: "low" } });
      expect(renamed).toMatchObject({ name: `${name}, again`, settings: { effort: "low" } });
      expect(gone).toBeInstanceOf(NotFound);
    }),
  );

  it.effect("keeps both of two changes that come at once", () =>
    Effect.gen(function* () {
      const seen = yield* Effect.forEach(
        Object.entries(yield* places),
        ([name, { change, settings }]: [string, Place]) =>
          Effect.gen(function* () {
            yield* atOnce(change({ model: MODEL, effort: "low" }), change({ settleAfterDays: 3 }), "settings");
            const { effort, settleAfterDays } = yield* settings;
            yield* change(NOTHING);
            return [name, { effort, settleAfterDays }] as const;
          }),
      );
      const each = { effort: "low", settleAfterDays: 3 };
      expect(Object.fromEntries(seen)).toEqual({ everywhere: each, preset: each, zone: each, project: each });
    }),
  );
});
