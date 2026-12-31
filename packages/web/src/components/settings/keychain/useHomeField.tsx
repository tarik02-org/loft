import { useProjects, useZones } from "@loft/client/queries/lists";
import type { CredentialHome } from "@loft/domain/CredentialMove";
import type { ProjectId } from "@loft/domain/Project";
import type { Zones } from "@loft/domain/Zones";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { OneOf } from "@loft/ui/fields";
import { useState } from "react";

import { ProjectPicker } from "#/components/projects/ProjectPicker.tsx";

interface HomeFieldOptions {
  /** What it begins with; the zones that are usual without it. */
  readonly first?: CredentialHome | undefined;
  /** The zones to begin with for who goes from a project to those. */
  readonly zones?: Zones | undefined;
}

/** Whom a credential is for, in a form: a project with those inside it, or zones. */
export function useHomeField({ first, zones: firstZones }: HomeFieldOptions) {
  const projects = useProjects();
  const known = useZones();
  const [kind, setKind] = useState(first?._tag ?? "Zones");
  const [chosen, setChosen] = useState<ProjectId>();
  const zones = useZonesField({ of: "ask", first: first?._tag === "Zones" ? first.zones : firstZones });
  // The last one that was used with a name of its own is the likeliest.
  const usual = projects
    .filter(({ isNamed }) => isNamed)
    .toSorted((one, other) => other.touchedAt - one.touchedAt)
    .at(0)?.id;
  const projectId = chosen ?? (first?._tag === "Project" ? first.projectId : undefined) ?? usual ?? projects[0]?.id;
  const home: CredentialHome =
    kind === "Project" && projectId !== undefined
      ? { _tag: "Project", projectId }
      : { _tag: "Zones", zones: zones.zones };
  return {
    home,
    field: (
      <>
        <OneOf
          label="Available in"
          {...(home._tag === "Project"
            ? { hint: "Threads of this project and of those inside it can ask for it. No others learn that it exists." }
            : {})}
          options={[
            { id: "Zones", name: known.length > 1 ? "Zones" : "All projects" },
            ...(projectId === undefined ? [] : [{ id: "Project" as const, name: "One project" }]),
          ]}
          value={home._tag}
          onChange={setKind}
        />
        {home._tag === "Project" ? (
          <ProjectPicker side="bottom" value={home.projectId} onPick={(id) => setChosen(id ?? undefined)} />
        ) : (
          zones.field
        )}
      </>
    ),
  };
}
