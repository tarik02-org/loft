import type { FolderId } from "@loft/domain/ProjectFolder";
import type { ChangedFile } from "@loft/domain/Repository";
import type { ComponentType, ReactNode } from "react";

import { Opening } from "../Opening.ts";
import type { TabAddress } from "../client/Tab.ts";

/** What is not committed in a folder that is a checkout. */
export interface KnownChanges {
  readonly branch: string | null;
  readonly files: ReadonlyArray<ChangedFile>;
}

export interface ChangesInProps {
  readonly folderIds: ReadonlyArray<FolderId>;
  /** Environments are asked only while it is. */
  readonly isWanted: boolean;
  /** Draws with what is known of each, in the same order. It is the same list again for as long as it says the same. */
  readonly children: (
    known: ReadonlyArray<{ readonly data: KnownChanges | undefined; readonly isFetching: boolean }>,
  ) => ReactNode;
}

/** Knows what has changed in folders, for the tree of files, the search for them, and what is said of changed lines. */
export interface ChangesKnown {
  readonly In: ComponentType<ChangesInProps>;
  /** The tab that shows them, for who is led to a line there. */
  readonly tab: TabAddress;
}

export class FolderChanges extends Opening<FolderChanges, ChangesKnown>()("@loft/plugin/web/FolderChanges") {}
