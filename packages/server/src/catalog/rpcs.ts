import { SettingsRpcs } from "@loft/domain/SettingsRpcs";
import { ZoneRpcs } from "@loft/domain/ZoneRpcs";
import * as Effect from "effect/Effect";

import { once } from "@loft/database/once";
import { Catalog } from "./Catalog.ts";

export const zoneRpcs = ZoneRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* Catalog;
    return ZoneRpcs.of({
      "zones.list": () => store.zones,
      "zones.create": ({ newId, ...zone }) =>
        once(
          newId,
          (id) => Effect.map(store.zones, (all) => all.find((one) => one.id === id)),
          store.createZone(zone, newId),
        ),
      "zones.update": ({ zoneId, ...zone }) => store.updateZone(zoneId, zone),
      "zones.remove": ({ zoneId }) => store.removeZone(zoneId),
    });
  }),
);

export const settingsRpcs = SettingsRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* Catalog;
    return SettingsRpcs.of({
      "settings.get": () => store.settings,
      "settings.change": (change) => store.changeSettings(change),
      "policies.list": () => store.policies,
      "policies.create": ({ newId, ...policy }) =>
        once(
          newId,
          (id) => Effect.map(store.policies, (all) => all.find((one) => one.id === id)),
          store.createPolicy(policy, newId),
        ),
      "policies.update": ({ policyId, ...policy }) => store.updatePolicy(policyId, policy),
      "policies.remove": ({ policyId }) => store.removePolicy(policyId),
      "presets.list": () => store.presets,
      "presets.create": ({ newId, ...preset }) =>
        once(
          newId,
          (id) => Effect.map(store.presets, (all) => all.find((one) => one.id === id)),
          store.createPreset(preset, newId),
        ),
      "presets.update": ({ presetId, ...preset }) => store.updatePreset(presetId, preset),
      "presets.configure": ({ presetId, settings }) => store.configurePreset(presetId, settings),
      "presets.remove": ({ presetId }) => store.removePreset(presetId),
      "tools.words": () => store.toolWords,
      "tools.say": (change) => store.sayOfTools(change),
      "levels.list": () => store.levels,
      "levels.create": ({ newId, ...level }) =>
        once(
          newId,
          (id) => Effect.map(store.levels, (all) => all.find((one) => one.id === id)),
          store.createLevel(level, newId),
        ),
      "levels.update": ({ levelId, ...level }) => store.updateLevel(levelId, level),
      "levels.remove": ({ levelId, replacedBy }) => store.removeLevel(levelId, replacedBy),
    });
  }),
);
