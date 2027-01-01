import { offeredBy } from "@loft/client/models/modelChoice";
import { useModels, useProfiles } from "@loft/client/queries/lists";
import type { ModelTask } from "@loft/domain/ModelTask";
import { chosenIn } from "@loft/domain/Profile";
import { modelOption, usesPlugin } from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import { ModelTasks } from "@loft/plugin/client/ModelTasks";
import { addedTo } from "@loft/plugin/host/contributed";
import { Problem } from "@loft/ui/notes";
import { OpenSource, SettingsSection } from "@loft/ui/settingsLayout";
import { ListChecksIcon } from "lucide-react";

import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { ModelRow } from "#/components/settings/agents/ModelRow.tsx";
import { useChoicesOnly, usePlaceSettings } from "#/components/settings/place.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { usePlugins } from "#/plugins/plugins.ts";

const PARTS = settingsParts({
  tasks: {
    title: "Models by task",
    description: "Which model does the small things beside your threads.",
    words: "small cheap title summary approval suggestion memory",
  },
  small: {
    title: "Default",
    description: "For every task that has no model of its own.",
    words: "small model cheap",
  },
});

const taskKey = ({ name }: ModelTask) => `task ${name}`;
/** What does it where nobody says anything. */
export const usualOf = ({ isThread }: ModelTask): string => (isThread === true ? "Same as new threads" : "Default");

/** Plugins come in any order. */
const useTasks = () =>
  addedTo(usePlugins().contributed, ModelTasks).toSorted((one, other) =>
    one.thing.title.localeCompare(other.thing.title),
  );

/** Which model does what beside the threads of a place. */
export function TaskModels() {
  const { settings: value, local, inherited, there, change: onChange, problem, kind } = usePlaceSettings();
  const models = useModels();
  const profiles = useProfiles();
  const tasks = useTasks();
  const choicesOnly = useChoicesOnly();
  const openSource = useOpenSource(tasksPage.name);
  const offered = offeredBy({ models, profiles }, there);
  return (
    <OpenSource value={openSource}>
      {kind !== "project" && <Problem error={problem} />}
      <SettingsSection {...PARTS.tasks}>
        <ModelRow
          part={PARTS.small}
          placeholder="The provider's cheapest"
          said={local.smallModel}
          above={inherited.smallModel}
          offered={offered}
          onSay={(smallModel) => {
            onChange(withSaid(value, { smallModel }));
          }}
        />
        {tasks
          .filter(
            ({ plugin, thing }) =>
              usesPlugin(there, plugin) || (choicesOnly && local.pluginOptions?.[thing.name] !== undefined),
          )
          .map(({ key, thing: task }) => (
            <ModelRow
              key={key}
              part={{ id: taskKey(task), title: task.title }}
              placeholder={usualOf(task)}
              said={chosenIn(local.pluginOptions?.[task.name])}
              above={modelOption(inherited, task.name)}
              offered={offered}
              onSay={(next) => {
                onChange(
                  withSaid(value, { pluginOptions: withSaid(value.pluginOptions ?? {}, { [task.name]: next }) }),
                );
              }}
            />
          ))}
      </SettingsSection>
    </OpenSource>
  );
}

export const tasksPage: OwnPage = {
  name: "tasks",
  title: PARTS.tasks.title,
  icon: ListChecksIcon,
  isByPlace: true,
  parts: Object.values(PARTS),
  Things: thingsOf(useTasks, (tasks) =>
    tasks.map(({ thing: task }) => ({ key: taskKey(task), title: task.title, detail: PARTS.tasks.title })),
  ),
  body: TaskModels,
};
