import { ModelOptionRow, TextOptionRow } from "@loft/plugin/kit/OptionRows";
import { SettingsSection } from "@loft/ui/settingsLayout";

import { PARTS, TASK, TOLD } from "../Titles.ts";

export function TitleSettings() {
  return (
    <SettingsSection {...PARTS.titles}>
      <ModelOptionRow name={TASK.name} part={PARTS.model} />
      <TextOptionRow name={TOLD} part={PARTS.instructions} placeholder="Such as: always in English" />
    </SettingsSection>
  );
}
