import type { ProjectId } from "@loft/domain/Project";
import type { Settings, GlobalSettings } from "@loft/domain/Settings";
import { changeOf } from "@loft/domain/SettingsChange";
import type { SaveZone, ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";

import { Catalog } from "../../src/catalog/Catalog.ts";
import { Projects } from "../../src/projects/Projects.ts";

// For tests that want a place to say this and nothing else, whatever it said before.

export const saveSettings = Effect.fnUntraced(function* (settings: GlobalSettings) {
  const catalog = yield* Catalog;
  yield* catalog.changeSettings(changeOf(yield* catalog.settings, settings));
});

export const saveZone = Effect.fnUntraced(function* (id: ZoneId, { name, settings }: SaveZone) {
  const { zones, updateZone } = yield* Catalog;
  const before = (yield* zones).find((one) => one.id === id) ?? { settings: {} };
  return yield* updateZone(id, { name, settings: changeOf(before.settings, settings) });
});

export const configure = Effect.fnUntraced(function* (id: ProjectId, { settings }: { readonly settings: Settings }) {
  const projects = yield* Projects;
  return yield* projects.configure(id, changeOf((yield* projects.get(id)).settings, settings));
});
