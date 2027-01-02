import { useProjects, useZones } from "@loft/client/queries/lists";
import { useSavePolicy } from "@loft/client/queries/policies";
import type { Holding, Policy, SavePolicy } from "@loft/domain/Policy";
import type { ZoneId } from "@loft/domain/Zone";
import { Chips, FieldGroup } from "@loft/ui/fields";
import { useState } from "react";

import { LinesDialog } from "#/components/permissions/LinesDialog.tsx";
import { ProjectChips } from "#/components/projects/ProjectChips.tsx";

interface PolicyDialogProps {
  /** A new one without it. */
  readonly policy?: Policy | undefined;
  /** What a new one begins as. */
  readonly like?: Policy;
  /** What is filled in at first, in the place of what the policy says. */
  readonly prepared?: SavePolicy | undefined;
  /** The zone that a new one is for at first; everywhere without it. */
  readonly zoneId?: ZoneId | undefined;
  readonly onClose: () => void;
}

const EVERYWHERE = "everywhere";

export function PolicyDialog({ policy, like, prepared, zoneId, onClose }: PolicyDialogProps) {
  const zones = useZones();
  const projects = useProjects();
  const save = useSavePolicy();
  const [holds, setHolds] = useState<ReadonlyArray<Holding>>(
    policy === undefined && zoneId !== undefined
      ? [{ _tag: "Zone", zoneId }]
      : ((prepared ?? policy ?? like)?.holds ?? [{ _tag: "Everywhere" }]),
  );
  const inProjects = holds.filter((one) => one._tag === "Project");
  const others = holds.filter((one) => one._tag !== "Project");
  const places: ReadonlyArray<{ readonly id: string; readonly name: string }> = [
    { id: EVERYWHERE, name: "Everywhere" },
    ...zones,
  ];
  return (
    <LinesDialog
      title={policy?.name ?? "New policy"}
      from={prepared ?? policy ?? (like && { ...like, name: `${like.name} 2` })}
      onSave={(wanted) => save.mutateAsync({ policy, wanted: { ...wanted, holds } })}
      onClose={onClose}
    >
      <Chips
        label="Applies"
        options={places}
        selected={others.map((one) => (one._tag === "Zone" ? one.zoneId : EVERYWHERE))}
        onChange={(chosen) => {
          setHolds([
            ...(chosen.includes(EVERYWHERE) ? [{ _tag: "Everywhere" } as const] : []),
            ...zones.filter(({ id }) => chosen.includes(id)).map(({ id }) => ({ _tag: "Zone", zoneId: id }) as const),
            ...inProjects,
          ]);
        }}
      />
      {projects.length > 0 && (
        <FieldGroup label="In projects">
          <ProjectChips
            projectIds={inProjects.map(({ projectId }) => projectId)}
            onChange={(ids) => {
              setHolds([...others, ...ids.map((projectId) => ({ _tag: "Project", projectId }) as const)]);
            }}
          />
        </FieldGroup>
      )}
    </LinesDialog>
  );
}
