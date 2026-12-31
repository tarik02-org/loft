import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { FolderAt, Project } from "@loft/domain/Project";

import { useAddFolder, useProjectFolders, useSetMainFolder } from "#/queries/folders.ts";

/** A folder that was chosen before. */
export interface Own {
  readonly path: string;
  readonly isMain: boolean;
  readonly isRepository: boolean;
}

/** In which folders work begins, in each of the environments that something is attached to. */
export interface MainFolders {
  /** Those chosen before; nothing while that is not known. */
  readonly ownIn: (environmentId: EnvironmentId) => ReadonlyArray<Own> | undefined;
  /** Above them, with the name of the environment. */
  readonly titleAt: (name: string) => string;
  /** Has work begin in one of its own, or in a new one. */
  readonly choose: (environmentId: EnvironmentId, path: string) => Effect.Effect<unknown, Reason>;
  /** Goes back to none, where that can be. */
  readonly leave?: (environmentId: EnvironmentId) => void;
}

/** Those that a project is to begin with, one for each environment. */
export const newFolders = (
  value: ReadonlyArray<FolderAt>,
  onChange: (folders: ReadonlyArray<FolderAt>) => void,
): MainFolders => {
  const without = (id: EnvironmentId) => value.filter(({ environmentId }) => environmentId !== id);
  return {
    ownIn: (id) =>
      value
        .filter(({ environmentId }) => environmentId === id)
        .map(({ path }) => ({ path, isMain: true, isRepository: false })),
    titleAt: (name) => `Folder on ${name}`,
    choose: (environmentId, path) =>
      Effect.sync(() => {
        onChange([...without(environmentId), { environmentId, path }]);
      }),
    leave: (id) => {
      onChange(without(id));
    },
  };
};

/** Those of a project that there is, which count for all of its threads. */
export function useMainFolders({ id, name, isNamed }: Pick<Project, "id" | "name" | "isNamed">): MainFolders {
  const { data } = useProjectFolders(id);
  const add = useAddFolder(id);
  const setMain = useSetMainFolder();
  const ownIn = (at: EnvironmentId) => data?.filter(({ environmentId }) => environmentId === at);
  return {
    ownIn,
    titleAt: (environment) => `Default folder${isNamed ? ` of ${name}` : ""} on ${environment}`,
    choose: (environmentId, path) => {
      const known = ownIn(environmentId)?.find((one) => one.path === path);
      return known === undefined ? add.run({ environmentId, path, isMain: true }) : setMain.run(known.id);
    },
  };
}
