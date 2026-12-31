import type { Folder } from "./FilePlace.ts";
import type { WorkspaceFile } from "./WorkspaceFile.ts";

/** What a tree has to know of a file. */
export interface TreeFile extends Pick<WorkspaceFile, "path" | "kind"> {
  /** Said at the end of its row, where it is known. */
  readonly size?: number | undefined;
}

/** A path as the tree names it: from the top, and a folder with a slash at its end. */
export const toTree = ({ path, kind }: TreeFile): string => `${path.slice(1)}${kind === "directory" ? "/" : ""}`;
export const fromTree = (path: string): string => `/${path.replace(/\/$/, "")}`;

/** What is known of a folder that is unfolded; neither of both until it was read. */
export interface FolderState {
  readonly folder: Folder | undefined;
  readonly error: string | undefined;
}
/** What is said at the end of a row. */
export interface Detail {
  readonly text: string;
  readonly title?: string;
}
