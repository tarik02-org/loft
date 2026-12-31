// @module-tag database
import { NotFound } from "@loft/domain/error";
import type { Settings } from "@loft/domain/Settings";
import type { SettingsChange } from "@loft/domain/SettingsChange";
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

/** Everywhere, a zone and a project, each with nothing to say yet. */
const places = Effect.gen(function* () {
  const catalog = yield* Catalog;
  const projects = yield* Projects;
  const { id: zoneId } = yield* zone;
  const { projectId } = yield* thread();
  return {
    everywhere: { change: catalog.changeSettings, settings: catalog.settings },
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

const NOTHING: SettingsChange = { effort: null, settleAfterDays: null };

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("changes what is said of one setting, and keeps the rest", () =>
    Effect.gen(function* () {
      const seen = yield* Effect.forEach(
        Object.entries(yield* places),
        ([name, { change, settings }]: [string, Place]) =>
          Effect.gen(function* () {
            yield* change({ effort: "low", settleAfterDays: 3 });
            yield* change({ settleAfterDays: null });
            const { effort, settleAfterDays } = yield* settings;
            yield* change(NOTHING);
            return [name, { effort, settleAfterDays }] as const;
          }),
      );
      const each = { effort: "low", settleAfterDays: undefined };
      expect(Object.fromEntries(seen)).toEqual({ everywhere: each, zone: each, project: each });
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
            yield* atOnce(change({ effort: "low" }), change({ settleAfterDays: 3 }), "settings");
            const { effort, settleAfterDays } = yield* settings;
            yield* change(NOTHING);
            return [name, { effort, settleAfterDays }] as const;
          }),
      );
      const each = { effort: "low", settleAfterDays: 3 };
      expect(Object.fromEntries(seen)).toEqual({ everywhere: each, zone: each, project: each });
    }),
  );
});
