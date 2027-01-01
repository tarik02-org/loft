import type { MessageFieldProps, ProjectFieldProps, WorkFieldsProps } from "@loft/plugin/kit/WorkFields";
import { FieldGroup } from "@loft/ui/fields";

import { PromptField } from "#/components/plugins/PromptField.tsx";
import { EnvironmentPicker } from "#/components/equipment/EnvironmentPicker.tsx";
import { ModelPicker } from "#/components/models/ModelPicker.tsx";
import { useModelChoice } from "@loft/client/choosing/useModelChoice";
import { ProjectPicker } from "#/components/projects/ProjectPicker.tsx";
import { useProjects } from "@loft/client/queries/lists";
import { useZoneForNew } from "@loft/client/finding/shownZone";

// Fields of the app for forms of plugins that set up what an agent does later: `docs/plugins/app.md`.

/** With which model and environments an agent works that begins by itself. */
export function WorkFields({
  projectId,
  zoneId: zoneOfNew,
  chosen,
  option,
  onChoose,
  environments,
  children,
}: WorkFieldsProps) {
  const forNew = useZoneForNew();
  const zoneId = useProjects().find(({ id }) => id === projectId)?.zoneId ?? zoneOfNew ?? forNew;
  const { offered, choice } = useModelChoice({ parentId: projectId }, zoneId, chosen, option);
  const work = choice && { model: choice.model, effort: choice.effort };
  return children({
    work,
    fields: (
      <FieldGroup label="Works with">
        <div className="flex flex-wrap items-center gap-1">
          <ModelPicker {...offered} agents={false} value={work} side="bottom" onChange={onChoose} />
          {environments !== undefined && (
            <EnvironmentPicker
              value={{ parentId: projectId, environmentIds: environments.ids }}
              zoneId={zoneId}
              onChange={({ environmentIds }) => {
                environments.onChange(environmentIds);
              }}
            />
          )}
        </div>
      </FieldGroup>
    ),
  });
}

export function MessageField({ projectId, ...field }: MessageFieldProps) {
  const projects = useProjects();
  return <PromptField {...field} project={projects.find(({ id }) => id === projectId)} />;
}

export const ProjectField = ({ value, none, onChange }: ProjectFieldProps) => (
  <div className="flex">
    <ProjectPicker none={none} side="bottom" value={value} onPick={onChange} />
  </div>
);
