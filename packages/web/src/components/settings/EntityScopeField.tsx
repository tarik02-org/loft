import { useProjects, useZones } from "@loft/client/queries/lists";
import type { EntityScope } from "@loft/domain/EntityScope";
import { ALL_ZONES, zonesSaid } from "@loft/domain/Zones";
import { ZonesChoice, zonesHint } from "@loft/plugin/kit/ZonesField";
import { OneOf } from "@loft/ui/fields";
import { useState } from "react";

import { ProjectPicker } from "#/components/projects/ProjectPicker.tsx";

export function useScopeLabel() {
  const projects = useProjects();
  const known = useZones();
  return ({ projectId, zones }: EntityScope) =>
    projectId === undefined
      ? zonesSaid(zones ?? ALL_ZONES, known)
      : `Project: ${projects.find(({ id }) => id === projectId)?.name ?? "Unavailable"}`;
}

interface Props {
  readonly value: EntityScope;
  readonly onChange: (scope: EntityScope) => void;
}

export function EntityScopeField({ value, onChange }: Props) {
  const projects = useProjects();
  const [last, setLast] = useState(value);
  const projectId = value.projectId ?? last.projectId ?? projects.find(({ isNamed }) => isNamed)?.id ?? projects[0]?.id;
  const zones = value.zones ?? last.zones ?? ALL_ZONES;
  return (
    <>
      {projectId !== undefined && (
        <OneOf
          label="Available in"
          options={[
            { id: "zones", name: "Zones" },
            { id: "project", name: "One project" },
          ]}
          value={value.projectId === undefined ? "zones" : "project"}
          onChange={(kind) => {
            setLast({ zones, projectId });
            onChange(kind === "project" ? { projectId } : { zones });
          }}
        />
      )}
      {value.projectId === undefined ? (
        <ZonesChoice value={zones} hint={zonesHint("use", zones)} onChange={(next) => onChange({ zones: next })} />
      ) : (
        <ProjectPicker
          side="bottom"
          value={value.projectId}
          onPick={(id) => {
            if (id !== null) {
              onChange({ projectId: id });
            }
          }}
        />
      )}
    </>
  );
}
