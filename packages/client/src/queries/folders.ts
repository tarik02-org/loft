import type * as Environment from "@loft/domain/Environment";
import type * as Project from "@loft/domain/Project";
import type { ProjectCommand } from "@loft/domain/ProjectCommand";
import type { AddFolder, FolderId } from "@loft/domain/ProjectFolder";
import { ask } from "@loft/plugin/host/ask";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { onHost } from "#/queries/environments.ts";
import { toldBy } from "#/queries/followChanges.ts";

/** The folders that a project works in. */
export const useProjectFolders = (projectId: Project.ProjectId) =>
  useQuery({
    ...toldBy([...KEYS.folders, projectId]),
    queryFn: () => ask(loft["folders.list"]({ projectId })),
  });

export const useAddFolder = (projectId: Project.ProjectId) =>
  useChange((folder: AddFolder) => onHost(folder.environmentId, loft["folders.add"]({ projectId, ...folder })), {
    reads: [KEYS.folders],
  });

export const useSetMainFolder = () =>
  useChange((folderId: FolderId) => loft["folders.setMain"]({ folderId }), { reads: [KEYS.folders] });

/** The folders of an environment that projects work in, which are known without asking it. */
export const useKnownFolders = (environmentId: Environment.EnvironmentId) =>
  useQuery({
    queryKey: [...KEYS.knownFolders, environmentId],
    queryFn: () => ask(loft["folders.known"]({ environmentId })),
  });

/** What is in a folder of an environment, if one is named. One that wakes has something to tell. */
export const useLookedInFolder = (
  environmentId: Environment.EnvironmentId,
  path: string | undefined,
  isAwake: boolean,
) =>
  useQuery({
    queryKey: [...KEYS.lookedInFolder, environmentId, isAwake, path],
    queryFn:
      path === undefined
        ? skipToken
        : () => ask(onHost(environmentId, loft["folders.lookIn"]({ environmentId, path }))),
    placeholderData: keepPreviousData,
    // Whoever waits is to hear at once that it cannot be reached.
    retry: false,
  });

export const useMakeFolder = (environmentId: Environment.EnvironmentId) =>
  useChange((path: string) => onHost(environmentId, loft["folders.make"]({ environmentId, path })), {
    reads: [KEYS.lookedInFolder],
  });

export const useRemoveFolder = () =>
  useChange((folderId: FolderId) => loft["folders.remove"]({ folderId }), { reads: [KEYS.folders] });

const NO_COMMANDS: ReadonlyArray<ProjectCommand> = [];
/** What files in the folders of a project offer behind `/`. They are read as somebody begins to type one. */
export const useProjectCommands = (
  projectId: Project.ProjectId | undefined,
  isWanted: boolean,
): ReadonlyArray<ProjectCommand> =>
  useQuery({
    queryKey: [...KEYS.projectCommands, projectId],
    queryFn: projectId === undefined ? skipToken : () => ask(loft["projectCommands.list"]({ projectId })),
    enabled: isWanted,
    retry: false,
  }).data ?? NO_COMMANDS;
