import { usePresets } from "@loft/client/queries/lists";
import { useRemovePreset } from "@loft/client/queries/presets";
import { saidIn } from "@loft/client/settings/saidIn";
import { Things } from "@loft/ui/Things";
import { LayersIcon } from "lucide-react";

import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { usePlaceNames } from "#/components/permissions/usePlaceNames.ts";
import { presetPlace } from "#/components/settings/place.tsx";
import { DELETE_WARNING, PresetBadge, PresetDialog } from "#/components/settings/PresetDialog.tsx";

function Presets() {
  const presets = usePresets();
  const remove = useRemovePreset();
  const openSettings = useOpenSettings();
  const nameOf = usePlaceNames(presets.flatMap(({ holds }) => holds));

  return (
    <Things
      id={null}
      title="Presets"
      description="Share settings across zones and projects. Change the priority to put a preset higher or lower."
      empty="No presets yet."
      things={presets}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      detail={({ holds, description }) => {
        const where = holds.length === 0 ? "Nowhere" : holds.map(nameOf).join(", ");
        return description ? `${description} · ${where}` : where;
      }}
      wordsOf={({ mode }) => mode}
      saysOf={({ settings }) => saidIn(settings)}
      state={(preset) => <PresetBadge {...preset} />}
      dialog={(_, onClose) => <PresetDialog onClose={onClose} />}
      onOpen={({ id }) => openSettings("general", undefined, presetPlace(id))}
      removes="Delete"
      warning={() => DELETE_WARNING}
      onRemove={({ id }) => remove.mutateAsync(id)}
    />
  );
}

export const presetsPage: OwnPage = {
  name: "presets",
  title: "Presets",
  icon: LayersIcon,
  words: "shared settings defaults enforced priority zones projects",
  Things: thingsOf(usePresets, (presets) =>
    presets.map(({ id, name, description, mode }) => ({ key: id, title: name, detail: description, words: mode })),
  ),
  body: Presets,
};
