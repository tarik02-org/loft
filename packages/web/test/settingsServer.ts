import { PresetId } from "@loft/domain/Preset";
import type { Preset, UpdatePreset } from "@loft/domain/Preset";
import { changedBy } from "@loft/domain/SettingsChange";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";

import type { StandInServer } from "./standInServer.ts";

export const preset = (
  settings: Preset["settings"],
  { name = "Office", id = name.toLowerCase(), ...overrides }: Partial<UpdatePreset> & { readonly id?: string } = {},
): Preset => ({
  id: PresetId.make(id),
  name,
  mode: "enforced",
  priority: 1,
  holds: [{ _tag: "Everywhere" }],
  ...overrides,
  settings,
});

export const setPresets = (
  server: StandInServer,
  presets: ReadonlyArray<Preset>,
  ...also: ReadonlyArray<"zones" | "settings">
) => {
  server.answer("presets.list", () => presets);
  server.tell("changes.watch", [[...also, "presets"]]);
};

export const editableZones = (
  initial: ReadonlyArray<Zone> = [
    { id: ZoneId.make("personal"), name: "Personal", isUsual: true, settings: {} },
    { id: ZoneId.make("work"), name: "Work", isUsual: false, settings: {} },
  ],
) => {
  const zones = {
    list: initial,

    get: (id: string): Zone => {
      const found = zones.list.find((one) => one.id === id);
      if (found === undefined) {
        throw new Error(`There is no zone ${id}`);
      }
      return found;
    },

    replace(zone: Zone) {
      zones.list = zones.list.map((one) => (one.id === zone.id ? zone : one));
    },

    answer(server: StandInServer) {
      server.answer("zones.list", () => zones.list);
      server.answer("zones.create", ({ newId, ...zone }) => {
        const made = { ...zone, isUsual: false, id: ZoneId.make(newId ?? "new") };
        zones.list = [...zones.list, made];
        return made;
      });
      server.answer("zones.update", ({ zoneId, name, isUsual, settings = {} }) => {
        if (isUsual === true) {
          zones.list = zones.list.map((one) => ({ ...one, isUsual: one.id === zoneId }));
        }

        const before = zones.get(zoneId);
        const after = { ...before, name: name ?? before.name, settings: changedBy(before.settings, settings) };
        zones.replace(after);
        return after;
      });
    },
  };
  return zones;
};
