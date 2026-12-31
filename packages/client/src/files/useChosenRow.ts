import { fileId } from "@loft/domain/FilePlace";
import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import type { WorkspaceFile } from "@loft/domain/WorkspaceFile";
import { useWanted } from "@loft/plugin/client/wanted";
import type { Wanted } from "@loft/plugin/client/wanted";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { folderKey, rowAt, rowOfFile, treePathOf, unfoldedTo } from "#/files/filePlaces.ts";
import type { Place, Row } from "#/files/filePlaces.ts";

interface ChosenRowOptions {
  readonly projectId: ProjectId;
  /** The top rows that are shown. */
  readonly places: ReadonlyArray<Place>;
  /** Those that could be, too. */
  readonly all: ReadonlyArray<Place>;
  readonly shared: ReadonlyMap<string, WorkspaceFile>;
  /** The file that the person sees beside the tree. */
  readonly current: FileAddress | undefined;
  /** The folder of a project that somebody is led to. */
  readonly wantedFolder: Wanted<ProjectId, FileAddress>;
  readonly setUnfolded: (change: (before: ReadonlySet<string>) => ReadonlySet<string>) => void;
  /** Somebody was led to a folder, which may be in a place that is not shown yet. */
  readonly onLed: (row: Row) => void;
}

/**
 * Which row of the tree is chosen: the folder that something has led to, or else the one that was pressed last, or else
 * the file that is in sight. Its folders are unfolded once, and stay afterwards as they are left.
 */
export function useChosenRow({
  projectId,
  places,
  all,
  shared,
  current,
  wantedFolder,
  setUnfolded,
  onLed,
}: ChosenRowOptions) {
  const currentKey = current === undefined ? "" : fileId(projectId, current);
  /** The folder that was pressed last, until another file is in sight. */
  const [pressed, setPressed] = useState<{ readonly folder: string; readonly beside: string }>();
  // Both rows are what the effects below go by.
  const currentRow = useMemo(
    () => (current === undefined ? undefined : rowOfFile(places, shared, current)),
    [current, places, shared],
  );
  /** The folder that something has led to, until the tree has it as the chosen one. */
  const wanted = useWanted(wantedFolder, projectId);
  const wantedRow = useMemo(
    () =>
      wanted === undefined
        ? undefined
        : rowOfFile(all, shared, { place: wanted.place, path: wanted.path.replace(/\/$/, "") }),
    [wanted, all, shared],
  );
  const lead = useEffectEvent((row: Row) => {
    onLed(row);
    setUnfolded((before) => new Set([...unfoldedTo([...before], row), folderKey(row.place.key, row.path)]));
  });
  const led = useRef<FileAddress>(undefined);
  useEffect(() => {
    if (wantedRow !== undefined && led.current !== wanted) {
      led.current = wanted;
      lead(wantedRow);
    }
  }, [wanted, wantedRow]);
  // One that comes up while the tree is there is shown in it. Afterwards folders stay as they are left.
  const revealed = useRef(currentKey);
  useEffect(() => {
    if (currentRow !== undefined && revealed.current !== currentKey) {
      revealed.current = currentKey;
      setUnfolded((before) => new Set(unfoldedTo([...before], currentRow)));
    }
  }, [currentRow, currentKey, setUnfolded]);

  const folder =
    wantedRow !== undefined
      ? treePathOf({ ...wantedRow, isFolder: true })
      : pressed?.beside === currentKey
        ? pressed.folder
        : undefined;
  const choose = (treePath: string) => {
    setPressed({ folder: treePath, beside: currentKey });
    wantedFolder.done(projectId);
  };
  return {
    /** The folder that is chosen, if it is one. */
    folder,
    row: folder === undefined ? currentRow : rowAt(places, folder),
    /** What the tree is to show as chosen. */
    treePath: folder ?? (currentRow === undefined ? undefined : treePathOf(currentRow)),
    choose,
    /** Lets go of the folder, as a file is opened. */
    forget: () => {
      setPressed(undefined);
      wantedFolder.done(projectId);
    },
  };
}
