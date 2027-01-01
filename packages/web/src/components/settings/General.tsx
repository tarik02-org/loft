import { Problem } from "@loft/ui/notes";
import { OpenSource } from "@loft/ui/settingsLayout";
import { Settings2Icon } from "lucide-react";

import type { OwnPage } from "#/components/frame/page.ts";
import { COMMITS } from "#/components/settings/KeyFields.tsx";
import { usePlaceSettings } from "#/components/settings/place.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { PLACE, SettingsFields } from "#/components/settings/SettingsFields.tsx";

/** What holds everywhere unless a zone or a project says something else, or what a zone says. */
function General() {
  const { zoneId, settings, kept, inherited, change, changed, problem } = usePlaceSettings();
  const openSource = useOpenSource();
  return (
    <OpenSource value={openSource}>
      <Problem error={problem} />
      <SettingsFields
        value={settings}
        kept={kept}
        inherited={inherited}
        zoneId={zoneId}
        hasRules={false}
        onChange={change}
        onSave={changed}
      />
    </OpenSource>
  );
}

export const generalPage: OwnPage = {
  name: "general",
  title: "General",
  isByPlace: true,
  icon: Settings2Icon,
  words: "defaults everywhere preferences",
  parts: [...Object.values(PLACE).filter((part) => part !== PLACE.level), ...Object.values(COMMITS)],
  body: General,
};
