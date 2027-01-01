import type { ModelSettings } from "@loft/domain/ModelSettings";
import type { Which } from "@loft/domain/Restriction";
import type * as Settings from "@loft/domain/Settings";
import { resolve } from "@loft/domain/Settings";
import { changedBy, changeOf, changedModel, changeOfModel } from "@loft/domain/SettingsChange";

/** A preset can decide one field without replacing what another says of the same family. */
function workByModel(layers: Settings.Resolved["modelSettings"]) {
  const sources = new Map<Which, Settings.Said<ModelSettings>[]>();
  const closer = new Map<Which, ModelSettings>();

  for (const { source, value } of layers.toReversed()) {
    for (const [which, settings] of Object.entries(value)) {
      const taken = closer.get(which);
      const visible = taken === undefined ? settings : changedModel(settings, changeOfModel(taken, {}));
      if (Object.keys(visible).length === 0) {
        continue;
      }

      const entries = sources.get(which) ?? [];
      entries.push({ source, value: visible });
      sources.set(which, entries);
      closer.set(which, changedModel(taken, visible));
    }
  }

  return sources;
}

/** Edits exclude enforced choices on both sides of a patch. The stored values still count as local. */
export function editing(stored: Settings.GlobalSettings, layers: ReadonlyArray<Settings.Layer>) {
  const inherited = resolve(layers);
  let locked: Settings.Settings = {};
  for (const { source, settings } of layers) {
    if (source.enforced) {
      const { limits: _limits, restrictions: _restrictions, repositories: _repositories, ...choices } = settings;
      locked = changedBy(locked, choices);
    }
  }
  const mask = changeOf(locked, {});
  const editable = (values: Settings.GlobalSettings) => changedBy(values, mask);
  return {
    stored,
    inherited,
    locked,
    kept: editable(stored),
    editable,
    modelSources: workByModel(inherited.modelSettings),
  };
}
