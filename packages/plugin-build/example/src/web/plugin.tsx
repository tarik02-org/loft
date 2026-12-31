import { PluginId } from "@loft/domain/Plugin";
import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { settingsParts } from "@loft/domain/SettingsPart";
import { Button } from "@loft/ui/button";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { RocketIcon } from "lucide-react";
import { useState } from "react";

const PARTS = settingsParts({
  launches: { title: "Launches", description: "What is noted by agents.", words: "wind pad" },
});

function LaunchesPage() {
  const [wind, setWind] = useState(0);
  return (
    <SettingsSection {...PARTS.launches}>
      <SettingsRow
        id={null}
        title="Wind"
        control={
          <span className="flex items-center gap-[7px] text-sky-700 sm:tracking-[0.03em]">
            {wind} m/s
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setWind(wind + 1);
              }}
            >
              Stronger
            </Button>
          </span>
        }
      />
    </SettingsSection>
  );
}

export default WebPlugin.make({
  id: PluginId.make("launches"),
  name: "Launches",
  description: "How strong the wind was at each pad, for agents that are told so.",
  layer: Pages.add({
    at: "settings",
    title: "Launches",
    icon: RocketIcon,
    about: "plugin",
    parts: Object.values(PARTS),
    body: () => <LaunchesPage />,
  }),
});
