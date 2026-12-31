import type { Project } from "@loft/domain/Project";
import { settingsParts } from "@loft/domain/SettingsPart";
import { insideOf } from "@loft/domain/projectTree";
import { useProjects } from "@loft/plugin/client/known";

import type { Automation } from "../Automation.ts";
import { useAutomationList, useAutomations } from "../client/automation.ts";
import { AutomationDialog } from "./AutomationDialog.tsx";
import { AutomationList } from "./AutomationList.tsx";

const { automations: PART } = settingsParts({ automations: { title: "Automations" } });

const nextOf = ({ nextAt }: Automation) => nextAt ?? Infinity;

/** Those of all projects, the next to run first. */
export function AllAutomations() {
  const { data, error } = useAutomationList();
  return (
    <AutomationList
      id={null}
      title="Automations"
      automations={data?.toSorted((one, other) => Number(other.isOn) - Number(one.isOn) || nextOf(one) - nextOf(other))}
      error={error}
      empty="No automations yet."
    />
  );
}

/** Those of a project, and of all that is inside it. */
export function ProjectAutomations({ project }: { readonly project: Project }) {
  const { data, error } = useAutomationList();
  const all = new Set([project.id, ...insideOf(useProjects(), project.id).map(({ id }) => id)]);
  const isOwn = ({ projectId }: Automation) => projectId === project.id;
  return (
    <AutomationList
      {...PART}
      projectId={project.id}
      automations={data
        ?.filter(({ projectId }) => all.has(projectId))
        .toSorted((one, other) => Number(isOwn(other)) - Number(isOwn(one)))}
      error={error}
      empty="No automations in this project."
    />
  );
}

/** One of them, by its ID; nothing once it is gone. */
export function OneAutomation({ id, onClose }: { readonly id: string; readonly onClose: () => void }) {
  const automation = useAutomations().find((one) => one.id === id);
  return automation === undefined ? null : <AutomationDialog automation={automation} onClose={onClose} />;
}
