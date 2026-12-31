import { useModels, useProfiles } from "@loft/client/queries/lists";
import { useGeneralSettings } from "@loft/client/queries/settings";
import { offeredBy } from "@loft/client/models/modelChoice";
import { withOwn } from "@loft/client/settings/settingsFor";
import { chosenIn } from "@loft/domain/Profile";
import { resolve } from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import { ModelTasks } from "@loft/plugin/client/ModelTasks";
import type { ModelOptionRowProps } from "@loft/plugin/kit/OptionRows";
import { Problem } from "@loft/ui/notes";

import { ModelRow } from "#/components/settings/agents/ModelRow.tsx";
import { usualOf } from "#/components/settings/agents/TaskModels.tsx";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

const NOTHING_ABOVE = resolve([]);

/** The model of a task, everywhere, on the page of its plugin. */
export function ModelOptionRow({ name, part }: ModelOptionRowProps) {
  const models = useModels();
  const profiles = useProfiles();
  const { contributed } = usePlugins();
  const { shown: settings, change, problem } = useGeneralSettings();
  const task = addedTo(contributed, ModelTasks).find(({ thing }) => thing.name === name)?.thing;
  return (
    task && (
      <>
        <ModelRow
          part={part}
          placeholder={usualOf(task)}
          said={chosenIn(settings.pluginOptions?.[name])}
          above={undefined}
          offered={offeredBy({ models, profiles }, withOwn(NOTHING_ABOVE, settings))}
          onSay={(next) => {
            const pluginOptions = withSaid(settings.pluginOptions ?? {}, { [name]: next });
            change(withSaid(settings, { pluginOptions }));
          }}
        />
        <Problem error={problem} />
      </>
    )
  );
}
