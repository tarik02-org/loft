import { useTemplates } from "@loft/client/queries/lists";
import { withSaid } from "@loft/domain/SettingsChange";
import { Problem } from "@loft/ui/notes";
import { OpenSource, SettingsSection } from "@loft/ui/settingsLayout";
import { Settings2Icon } from "lucide-react";

import type { OwnPage } from "#/components/frame/page.ts";
import { PARTS as PROJECT, Repositories, TemplateSetting } from "#/components/projects/ProjectSettings.tsx";
import { COMMITS } from "#/components/settings/KeyFields.tsx";
import { usePlaceSettings } from "#/components/settings/place.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { PLACE, SettingsFields } from "#/components/settings/SettingsFields.tsx";

function PresetTemplate() {
  const { settings } = usePlaceSettings();
  const templates = useTemplates();
  return templates.length === 0 && settings.template === undefined ? null : (
    <SettingsSection {...PROJECT.work}>
      <TemplateSetting />
    </SettingsSection>
  );
}

/** What holds everywhere unless a zone or a project says something else, or what a zone says. */
function General() {
  const { kind, settings, change, problem } = usePlaceSettings();
  const openSource = useOpenSource();
  return (
    <OpenSource value={openSource}>
      <Problem error={problem} />
      <SettingsFields />
      {kind === "preset" && (
        <>
          <PresetTemplate />
          <Repositories
            own={settings.repositories ?? []}
            inherited={[]}
            onChange={(repositories) => change(withSaid(settings, { repositories }))}
          />
        </>
      )}
    </OpenSource>
  );
}

export const generalPage: OwnPage = {
  name: "general",
  title: "General",
  isByPlace: true,
  icon: Settings2Icon,
  words: "defaults everywhere preferences",
  parts: [
    ...Object.values(PLACE).filter((part) => part !== PLACE.level && part !== PLACE.atOnce),
    ...Object.values(COMMITS),
  ],
  body: General,
};
