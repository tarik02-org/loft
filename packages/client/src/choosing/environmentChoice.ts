import type { EnvironmentId } from "@loft/domain/Environment";
import type * as Project from "@loft/domain/Project";
import type * as Zone from "@loft/domain/Zone";

import { attachedIn, environmentIn } from "#/equipment/environments.ts";
import type { KnownEnvironment } from "#/equipment/environments.ts";
import { environmentsAtFirst, fitsTogether } from "#/equipment/equipment.ts";
import type { MainFolders } from "#/folders/mainFolders.ts";
import { useComputers, useEnvironments, useMachines, useProjects } from "#/queries/lists.ts";
import type { useEquipmentLists } from "#/queries/together.ts";
import { settingsFor } from "#/settings/settingsFor.ts";

/** Where work begins, and what the project for it is to be called, if somebody has said that. */
export type StartPlace = Project.NewPlace & Pick<Project.Beginning, "name">;

/** The usual environments of a project come with it, and those attached already stay. */
export const withUsual = (
  lists: ReturnType<typeof useEquipmentLists>,
  environmentIds: ReadonlyArray<EnvironmentId>,
  chosen: Project.ProjectId | null,
): ReadonlyArray<EnvironmentId> => {
  const parent = lists.projects.find(({ id }) => id === chosen);
  return parent === undefined
    ? environmentIds
    : [
        ...new Set([
          ...environmentIds,
          ...environmentsAtFirst(lists, parent.zoneId, settingsFor(lists, { parentId: parent.id })),
        ]),
      ];
};

interface EnvironmentChoiceOptions {
  readonly value: StartPlace;
  /** The project's, once it has one. */
  readonly zoneId: Zone.ZoneId;
  /** In which folder of each work begins. Without it, nobody is asked for one. */
  readonly folders: MainFolders | undefined;
}

/** The environments that threads work with, those that could be attached, and where work begins in each. */
export function useEnvironmentChoice({ value, zoneId, folders }: EnvironmentChoiceOptions) {
  const lists = {
    projects: useProjects(),
    environments: useEnvironments(),
    machines: useMachines(),
    computers: useComputers(),
  };
  const { parentId, environmentIds } = value;
  const ownIn = (id: EnvironmentId) => folders?.ownIn(id) ?? [];
  const beginsIn = ({ id, folder }: KnownEnvironment) =>
    folders === undefined ? undefined : (ownIn(id).find(({ isMain }) => isMain)?.path ?? folder);
  return {
    known: (id: EnvironmentId) => environmentIn(lists, id),
    ownIn,
    beginsIn,
    called: (environment: KnownEnvironment, nameOf: (path: string) => string) => {
      if (environment.isTurnedOff) {
        return `${environment.name}: turned off`;
      }
      const path = beginsIn(environment);
      return path === undefined ? environment.name : `${environment.name} · ${nameOf(path)}`;
    },
    attached: attachedIn(lists.environments, environmentIds)
      .map(({ id }) => environmentIn(lists, id))
      // What it says has room for one, which is to be one that works.
      .toSorted((a, b) => Number(a.isTurnedOff) - Number(b.isTurnedOff)),
    offered: lists.environments
      .filter(
        ({ id, isTurnedOff }) =>
          environmentIds.includes(id) ||
          (isTurnedOff !== true && fitsTogether(lists, { parentId, environmentIds: [...environmentIds, id] }, zoneId)),
      )
      .map(({ id }) => environmentIn(lists, id)),
    /** With one more, or without it. */
    toggled: (id: EnvironmentId): StartPlace => ({
      ...value,
      environmentIds: environmentIds.includes(id)
        ? environmentIds.filter((other) => other !== id)
        : [...environmentIds, id],
    }),
  };
}
