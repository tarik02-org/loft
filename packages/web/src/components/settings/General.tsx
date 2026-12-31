import { useSettings } from "@loft/client/queries/lists";
import { resolve } from "@loft/domain/Settings";
import { Problem } from "@loft/ui/notes";
import { OpenSource } from "@loft/ui/settingsLayout";
import { Settings2Icon } from "lucide-react";

import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { COMMITS } from "#/components/settings/KeyFields.tsx";
import { usePlaceSettings } from "#/components/settings/place.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { PLACE, SettingsFields, pluginKey, switchedPlugins } from "#/components/settings/SettingsFields.tsx";
import { usePlugins } from "#/plugins/plugins.ts";

const NOTHING_ABOVE = resolve([]);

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
        isKept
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
  // That of plugins is there only with a switch in it, and is listed with them below. Levels are on a page of their own.
  parts: [
    ...Object.values(PLACE).filter((part) => ![PLACE.plugins, PLACE.level].includes(part)),
    ...Object.values(COMMITS),
  ],
  Things: thingsOf(
    () => ({ settings: useSettings(), infos: usePlugins().infos }),
    ({ settings, infos = [] }) => {
      const switched = switchedPlugins(infos, settings, NOTHING_ABOVE);
      const { id: key, title, description = "", words = "" } = PLACE.plugins;
      return switched.length === 0
        ? []
        : [
            { key, title, words: `${description} ${words}` },
            ...switched.map(({ id, name }) => ({ key: pluginKey(id), title: name, detail: title, words })),
          ];
    },
  ),
  body: General,
};
