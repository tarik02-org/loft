import type { Environment } from "@loft/domain/Environment";
import type { ProjectFolder } from "@loft/domain/ProjectFolder";
import * as PosixPath from "@loft/utils/PosixPath";

/** A path with `~` for the home folder, if that is known. */
export const shortPath = (path: string, home: string | undefined): string =>
  home !== undefined && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path;

/** What a folder is called; the one at the top has no other name than its path. */
export const folderName = (path: string): string => PosixPath.name(path) || path;

/** The environments that a project has no folder in. */
export const withoutFolder = <Attached extends Pick<Environment, "id">>(
  attached: ReadonlyArray<Attached>,
  folders: ReadonlyArray<Pick<ProjectFolder, "environmentId">>,
): ReadonlyArray<Attached> => attached.filter(({ id }) => !folders.some(({ environmentId }) => environmentId === id));
