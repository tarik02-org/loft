import type { ModelSettings } from "@loft/domain/ModelSettings";
import type { Which } from "@loft/domain/Restriction";
import type * as Settings from "@loft/domain/Settings";
import { resolve } from "@loft/domain/Settings";
import { changedBy, changeOf, changedModel, changeOfModel } from "@loft/domain/SettingsChange";

/** A preset can decide one field without replacing what another says of the same family. */
function workByModel(layers: Settings.Resolved["modelSettings"]) {
  const sources = new Map<Which, Settings.Said<ModelSettings>[]>();
  const locked = new Map<Which, ModelSettings>();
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
      const combined = changedModel(taken, visible);
      closer.set(which, combined);
      if (source.enforced) {
        locked.set(which, combined);
      }
    }
  }

  return { modelSources: sources, lockedModels: locked };
}

/** Edits exclude enforced choices on both sides of a patch. The stored values still count as local. */
export function editing(stored: Settings.GlobalSettings, layers: ReadonlyArray<Settings.Layer>) {
  const inherited = resolve(layers);
  const masks = layers.flatMap(({ source, settings }) => {
    if (!source.enforced) {
      return [];
    }
    const { limits: _limits, restrictions: _restrictions, repositories: _repositories, ...choices } = settings;
    return [changeOf(choices, {})];
  });
  const editable = (values: Settings.GlobalSettings) => masks.reduce<Settings.GlobalSettings>(changedBy, values);
  return { inherited, kept: editable(stored), editable, ...workByModel(inherited.modelSettings) };
}
