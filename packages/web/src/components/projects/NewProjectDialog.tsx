import { useZoneForNew } from "@loft/client/finding/shownZone";
import { newChoiceOf } from "@loft/client/projects/projectChoices";
import { useProjectsToPick, useProjects, useZones } from "@loft/client/queries/lists";
import { useCreateProject } from "@loft/client/queries/projects";
import type { ProjectId } from "@loft/domain/Project";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, FieldGroup, Labeled } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { ProjectPicker } from "#/components/projects/ProjectPicker.tsx";

export interface NewProjectDialogProps {
  /** What it is asked for in. Another one can be chosen. */
  readonly parentId: ProjectId | null;
  readonly onClose: () => void;
}

/** Makes a project without a thread, and goes to its page. */
export function NewProjectDialog({ parentId: asked, onClose }: NewProjectDialogProps) {
  const projects = useProjects();
  const known = useProjectsToPick();
  const zones = useZones();
  const forNew = useZoneForNew();
  const create = useCreateProject();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [parentId, setParentId] = useState(asked);
  const [zoneId, setZoneId] = useState(forNew);
  const isTaken = newChoiceOf(projects, name, parentId)?.isTaken === true;
  return (
    <FormDialog
      title="New project"
      action="Create"
      onClose={onClose}
      onSubmit={() =>
        create
          .mutateAsync({ parentId, name: name.trim(), settings: {}, ...(parentId === null ? { zoneId } : {}) })
          .then(({ id }) =>
            navigate({
              to: "/projects/$projectId/about",
              params: { projectId: id },
              search: { settings: undefined },
            }),
          )
      }
    >
      <Field
        autoFocus
        label="Name"
        name="name"
        required
        pattern=".*\S.*"
        value={name}
        onChange={({ currentTarget }) => {
          setName(currentTarget.value);
        }}
        // It keeps its room, or the rest would move under who writes.
        hint={<span className="block min-h-lh">{isTaken && "There is one with this name already"}</span>}
      />
      <FieldGroup label="Inside">
        <div className="flex">
          <ProjectPicker projects={known} none="No other project" side="bottom" value={parentId} onPick={setParentId} />
        </div>
      </FieldGroup>
      {zones.length > 1 && parentId === null && (
        <Labeled label="Zone">
          <Select
            aria-label="Zone"
            value={zoneId}
            options={zones.map((zone) => [zone.id, zone.name] as const)}
            onChange={setZoneId}
          />
        </Labeled>
      )}
    </FormDialog>
  );
}
