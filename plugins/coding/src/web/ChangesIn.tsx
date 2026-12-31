import type { ChangesInProps } from "@loft/plugin/web/FolderChanges";

import { useChangesIn } from "../client/changes.ts";

/** Tells the app what is not committed in these folders. */
export const ChangesIn = ({ folderIds, isWanted, children }: ChangesInProps) =>
  children(useChangesIn(folderIds, isWanted));
