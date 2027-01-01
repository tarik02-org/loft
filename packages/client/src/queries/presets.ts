import type { PresetId, SavePreset } from "@loft/domain/Preset";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";

interface Saving {
  readonly presetId: PresetId | undefined;
  readonly wanted: SavePreset;
}

export const useSavePreset = () =>
  useChange(
    ({ presetId, wanted }: Saving) => {
      if (presetId === undefined) {
        return loft["presets.create"](wanted);
      }

      const { settings: _settings, ...details } = wanted;
      return loft["presets.update"]({ presetId, ...details });
    },
    { reads: [KEYS.presets] },
  );

export const useRemovePreset = () =>
  useChange((presetId: PresetId) => loft["presets.remove"]({ presetId }), { reads: [KEYS.presets] });
