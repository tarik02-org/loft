import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import type { FolderId } from "@loft/domain/ProjectFolder";
import { HOME, isOnlyRead } from "@loft/domain/WorkspaceFile";
import type { WorkspaceFile } from "@loft/domain/WorkspaceFile";
import * as PosixPath from "@loft/utils/PosixPath";

import type { Carried } from "@loft/plugin/client/Carried";
import { mentionOfRow, outermost, rowAt, treePathOf } from "#/files/filePlaces.ts";
import type { Place, Row } from "#/files/filePlaces.ts";

// What the rows of the tab Files stand for, and what can be done with them.

/** What is kept on the server, by the paths it is shown with. */
type Shared = ReadonlyMap<string, WorkspaceFile>;

export interface FilesShown {
  readonly projectId: ProjectId;
  readonly places: ReadonlyArray<Place>;
  readonly shared: Shared;
}

/** The full path of a row on the server, if it is there. */
export const sharedPath = (shared: Shared, { place, path }: Row): string | undefined =>
  place.at !== null ? undefined : path === "" ? HOME : shared.get(path)?.path;

/** The full path of a row, where it is. */
export const fullPath = (shared: Shared, row: Row): string | undefined =>
  row.place.at === null
    ? sharedPath(shared, row)
    : [row.place.folder, ...(row.path === "" ? [] : [row.path])].join("/");

/** By which a file can be opened; nothing for a folder, and for what the server does not have any more. */
export function addressOf(shared: Shared, row: Row): FileAddress | undefined {
  const path = row.place.at === null ? sharedPath(shared, row) : row.path;
  return row.isFolder || path === undefined ? undefined : { place: row.place.at, path };
}

/** Whether the server always has a folder, so that it can only be emptied. */
export const isRoot = (path: string): boolean => path === HOME || path === "/tmp";

/** What is deleted with a row, if it can be. */
export function removable(shared: Shared, row: Row): string | undefined {
  const path = sharedPath(shared, row);
  return path === undefined || isOnlyRead(path) ? undefined : path;
}

/** The folder on the server that a row stands for, or is in: files are uploaded there. */
export function uploadFolder(shared: Shared, row: Row | undefined): string {
  const path = row === undefined ? undefined : removable(shared, row);
  return row === undefined || path === undefined ? HOME : row.isFolder ? path : PosixPath.parent(path);
}

/** The folder that files go to when they are dropped on a row, or beside all; nothing where none can be. */
export function dropFolder({ places, shared }: Pick<FilesShown, "places" | "shared">, row: Row | undefined) {
  const place = places.find(({ at }) => at === null);
  if (place === undefined || (row !== undefined && row.place.at !== null)) {
    return undefined;
  }
  const target = uploadFolder(shared, row);
  const path = [...shared].find(([, file]) => file.path === target)?.[0] ?? "";
  return { place, path, isFolder: true } satisfies Row;
}

/** What a message gets of these rows. */
export const carriedRows = (
  { projectId, places, shared }: FilesShown,
  treePaths: ReadonlyArray<string>,
): ReadonlyArray<Carried> =>
  treePaths.flatMap((treePath) => {
    const row = rowAt(places, treePath);
    const path = row === undefined ? undefined : fullPath(shared, row);
    return row === undefined || path === undefined
      ? []
      : [{ mention: mentionOfRow(projectId, row, row.place.at === null ? path : row.path), path }];
  });

/** The rows that something done with one is for: all that are chosen, if it is among them. */
const withRow = (chosen: ReadonlyArray<string>, row: Row): ReadonlyArray<string> => {
  const treePath = treePathOf(row);
  return chosen.includes(treePath) ? chosen : [treePath];
};

/** What is mentioned from the menu of a row. */
export const mentionedWith = (shown: FilesShown, chosen: ReadonlyArray<string>, row: Row): ReadonlyArray<Carried> =>
  carriedRows(shown, outermost(withRow(chosen, row)));

/** The folders of the project that are taken away from the menu of a row. */
export const takenAwayWith = (
  places: ReadonlyArray<Place>,
  chosen: ReadonlyArray<string>,
  row: Row,
): ReadonlyArray<FolderId> =>
  withRow(chosen, row).flatMap((treePath) => {
    const one = rowAt(places, treePath);
    return one?.path !== "" || one.place.own === undefined ? [] : [one.place.own.id];
  });

/** Whether a folder could be the main one of its environment, in place of another. */
export const canBeMain = (places: ReadonlyArray<Place>, place: Place): boolean =>
  place.own?.isMain === false &&
  places.some(
    ({ key, own, environmentId }) => own !== undefined && key !== place.key && environmentId === place.environmentId,
  );
