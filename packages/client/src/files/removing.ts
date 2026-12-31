import * as PosixPath from "@loft/utils/PosixPath";

import { isRoot } from "#/files/fileRows.ts";
import type { Removing } from "#/files/rowActions.ts";

/** What is asked before a file or a folder on the server is deleted. */
export const removingWords = ({ path, isFolder }: Removing) => ({
  title: isRoot(path) ? `Empty ${path}?` : `Delete ${PosixPath.name(path)}?`,
  description: isFolder
    ? "Everything in it is deleted for every thread in this project. This can't be undone."
    : "It is deleted for every thread in this project. This can't be undone.",
  action: isRoot(path) ? "Empty" : "Delete",
});
