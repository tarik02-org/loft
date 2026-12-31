import type { ProjectId } from "@loft/domain/Project";

import { scopeKey } from "../Memory.ts";
import type { MemoryScope } from "../Memory.ts";
import type { Reach } from "./Memories.ts";

export const projectIdsOf = ({ own, parents }: Reach): ReadonlyArray<ProjectId> =>
  [own, ...parents].map(({ id }) => id);

export const scopesOf = (reach: Reach): ReadonlyArray<MemoryScope> => {
  const { zone } = reach;
  const zoneId = zone.id;
  const ofProjects = projectIdsOf(reach).map((projectId) => ({ _tag: "Project" as const, zoneId, projectId }));
  return [
    ...zone.allRepositories.map((repository) => ({ _tag: "Repository" as const, zoneId, repository })),
    ...ofProjects,
    ...zone.environments.map(({ id }) => ({ _tag: "Environment" as const, zoneId, environmentId: id })),
    { _tag: "Zone", zoneId },
    { _tag: "Global" },
  ];
};

export const reaches = (reach: Reach, scope: MemoryScope): boolean =>
  (reach.isTold?.(scope) ?? true) && scopesOf(reach).some((one) => scopeKey(one) === scopeKey(scope));
