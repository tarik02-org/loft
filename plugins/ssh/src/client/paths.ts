import type { FileEntry, Folder } from "@loft/domain/FilePlace";
import * as PosixPath from "@loft/utils/PosixPath";
import * as SearchWords from "@loft/utils/SearchWords";

// The rows of the tree, each by its label and the path below that: `Home folder/site/Caddyfile`. That of a folder ends
// with a slash.

export const HOME = "Home folder";
export const ALL = "Whole host";
export const LABELS: ReadonlyArray<string> = [HOME, ALL];

export const isFolderRow = (row: string): boolean => row.endsWith("/");
/** Those that are there on every host. */
export const isTop = (row: string): boolean => row === `${HOME}/` || row === `${ALL}/`;

/** The full path of a row there. */
export function pathOfRow(row: string, home: string): string {
  const [label = "", ...rest] = row.replace(/\/$/, "").split("/");
  const below = rest.join("/");
  const top = label === HOME ? home.replace(/\/$/, "") : "";
  return below === "" ? top || "/" : `${top}/${below}`;
}

export const rowAbove = (row: string): string => row.replace(/[^/]+\/?$/, "");
/** The folder that a row is, or is in. */
export const folderOfRow = (row: string): string => (row === "" ? `${HOME}/` : isFolderRow(row) ? row : rowAbove(row));

export const joined = (folder: string, name: string): string => (folder === "/" ? `/${name}` : `${folder}/${name}`);
export const besides = (path: string, name: string): string => joined(PosixPath.parent(path), name);

/** Of what was read by now: those with these words in their names, and the folders that are open, as they lead there. */
export function filtered(folder: Folder, row: string, words: string, open: ReadonlySet<string>): Folder {
  const wanted = SearchWords.of(words);
  const isKept = ({ name, kind }: FileEntry) =>
    SearchWords.areIn(name, wanted) || (kind === "directory" && open.has(`${row}${name}/`));
  return wanted.length === 0 ? folder : { ...folder, entries: folder.entries.filter(isKept) };
}
