import type { PresetId, UpdatePreset } from "@loft/domain/Preset";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";

interface Saving {
  readonly presetId: PresetId | undefined;
  readonly wanted: UpdatePreset;
}

export const useSavePreset = () =>
  useChange(
    ({ presetId, wanted }: Saving) =>
      presetId === undefined
        ? loft["presets.create"]({ ...wanted, settings: {} })
        : loft["presets.update"]({ presetId, ...wanted }),
    { reads: [KEYS.presets] },
  );

export const useRemovePreset = () =>
  useChange((presetId: PresetId) => loft["presets.remove"]({ presetId }), { reads: [KEYS.presets] });
