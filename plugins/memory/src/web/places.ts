import type { SelectOptionGroup } from "@loft/ui/select";
import { MemoryType, scopeKey } from "../Memory.ts";
import type { MemoryBatchLine, MemoryScope } from "../Memory.ts";
import type { KnownRepository } from "../MemoryRpcs.ts";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { ProjectId } from "@loft/domain/Project";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ZoneId } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";

export const TYPES: Readonly<Record<MemoryType, string>> = {
  user: "About you",
  feedback: "How to work",
  project: "Project",
  reference: "Reference",
};
export const TYPE_OPTIONS = MemoryType.literals.map((id) => ({ id, name: TYPES[id] }));

interface Named {
  readonly name: string;
}
interface Places {
  readonly zones: ReadonlyArray<Named & { readonly id: ZoneId }>;
  readonly projects: ReadonlyArray<Named & { readonly id: ProjectId; readonly parentId: ProjectId | null }>;
  readonly environments: ReadonlyArray<Named & { readonly id: EnvironmentId }>;
}

const nameIn = (things: ReadonlyArray<Named & { readonly id: string }>, id: string, what: string): string =>
  things.find((thing) => thing.id === id)?.name ?? `a deleted ${what}`;

/**
 * Whether a project's own page has it. One that was remembered in another zone stayed there when the project was moved,
 * and is seen in the settings alone.
 */
export const isOnProjectPage = (
  scope: MemoryScope,
  projects: ReadonlyArray<{ readonly id: ProjectId; readonly zoneId: ZoneId }>,
): boolean =>
  scope._tag === "Project" && projects.some(({ id, zoneId }) => id === scope.projectId && zoneId === scope.zoneId);

/** Where a memory applies, in a word. With one zone, nobody is told of it. */
export function placeName(scope: MemoryScope, { zones, projects, environments }: Places): string {
  const within = (name: string, zoneId: ZoneId) =>
    zones.length > 1 ? `${name} in ${nameIn(zones, zoneId, "zone")}` : name;
  switch (scope._tag) {
    case "Global":
      return "Everywhere";
    case "Zone":
      return `Zone ${nameIn(zones, scope.zoneId, "zone")}`;
    case "Project":
      return within(
        lineTo(byId(projects), scope.projectId)
          .map(({ name }) => name)
          .join(" / ") || "a deleted project",
        scope.zoneId,
      );
    case "Repository":
      return within(scope.repository, scope.zoneId);
    case "Environment":
      return within(nameIn(environments, scope.environmentId, "environment"), scope.zoneId);
  }
}

interface PlaceGroup {
  readonly heading: string;
  readonly scopes: ReadonlyArray<MemoryScope>;
}

const HEADINGS: ReadonlyArray<readonly [MemoryScope["_tag"], string]> = [
  ["Global", "All zones"],
  ["Zone", "Zones"],
  ["Project", "Projects"],
  ["Repository", "Repositories"],
  ["Environment", "Environments"],
];

/** Each place once, by its kind. Kinds without any are left out. */
export function grouped(scopes: ReadonlyArray<MemoryScope>): ReadonlyArray<PlaceGroup> {
  const once = [...new Map(scopes.map((scope) => [scopeKey(scope), scope])).values()];
  return HEADINGS.map(([kind, heading]) => ({ heading, scopes: once.filter(({ _tag }) => _tag === kind) })).filter(
    ({ scopes: some }) => some.length > 0,
  );
}

/** Places to choose from, by their keys. */
export const placeOptions = (
  scopes: ReadonlyArray<MemoryScope>,
  names: Parameters<typeof placeName>[1],
): ReadonlyArray<SelectOptionGroup> =>
  grouped(scopes).map(({ heading, scopes: some }) => ({
    heading,
    options: some.map((scope) => [scopeKey(scope), placeName(scope, names)] as const),
  }));

/** All places that a memory can be for. */
export const allPlaces = (
  {
    zones,
    parents,
    environments,
  }: {
    readonly zones: ReadonlyArray<{ readonly id: ZoneId }>;
    readonly parents: ReadonlyArray<{ readonly id: ProjectId; readonly zoneId: ZoneId }>;
    readonly environments: ReadonlyArray<{ readonly id: EnvironmentId; readonly zones: Zones }>;
  },
  repositories: ReadonlyArray<KnownRepository>,
): ReadonlyArray<MemoryScope> => [
  { _tag: "Global" },
  ...zones.map(({ id }) => ({ _tag: "Zone" as const, zoneId: id })),
  ...parents.map(({ id, zoneId }) => ({ _tag: "Project" as const, zoneId, projectId: id })),
  ...repositories.map(({ zoneId, repository }) => ({ _tag: "Repository" as const, zoneId, repository })),
  ...environments.flatMap((environment) =>
    zones
      .filter(({ id }) => isIn(environment.zones, id))
      .map(({ id }) => ({ _tag: "Environment" as const, zoneId: id, environmentId: environment.id })),
  ),
];

/** What a batch did to a memory, in a word. */
export function describeStep({ before, after, mergedInto }: MemoryBatchLine["steps"][number]): string {
  if (before === null) {
    return `Added ${after.name}`;
  }
  if (after === null) {
    return `${mergedInto === null ? "Deleted" : "Merged"} ${before.name}`;
  }
  const isMoved = scopeKey(before.scope) !== scopeKey(after.scope);
  const renamed = before.name === after.name ? "" : `, before ${before.name}`;
  return `${isMoved ? "Moved" : "Changed"} ${after.name}${renamed}`;
}
