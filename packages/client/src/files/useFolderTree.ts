import { computerState } from "#/equipment/computers.ts";
import { canAsk } from "#/equipment/environments.ts";
import { machineState } from "#/equipment/machines.ts";
import { useFolders } from "#/queries/environmentFiles.ts";
import { useComputers, useMachines } from "#/queries/lists.ts";
import type { Project } from "@loft/domain/Project";
import type { WorkspaceFile } from "@loft/domain/WorkspaceFile";
import { useViewSet } from "@loft/plugin/client/view";
import * as FileSize from "@loft/utils/FileSize";
import { useCallback, useMemo } from "react";

import type { Detail, FolderState } from "@loft/domain/fileTree";
import { folderKey, isTold, openFolders, rowAt, sharedFiles, sharedFolder, treePathOf } from "#/files/filePlaces.ts";
import type { Place } from "#/files/filePlaces.ts";

const NO_FILES: ReadonlyArray<WorkspaceFile> = [];
const count = new Intl.NumberFormat("en");

/** What is in the folders of these places that a person has unfolded. */
export function useFolderTree(
  { id: projectId }: Pick<Project, "id">,
  places: ReadonlyArray<Place>,
  files: ReadonlyArray<WorkspaceFile> | undefined,
  shown: boolean,
) {
  const machines = useMachines();
  const computers = useComputers();

  // The tree is told of what is new by effects (`PlacesTree.tsx`), and folders are read again by the one below. They go by
  // whether a thing is the same one, and so does all that is made of another here.
  const labels = useMemo(() => places.map(({ label }) => label), [places]);
  const asleep = useMemo(
    () =>
      new Map([
        ...machines.flatMap((machine) =>
          canAsk(machine) ? [] : [[machine.environmentId, machineState(machine).word.toLowerCase()] as const],
        ),
        // Said as of when it was there last, or all here would be another one with each minute.
        ...computers.flatMap((computer) =>
          canAsk(undefined, computer)
            ? []
            : [[computer.environmentId, computerState(computer, computer.seenAt).word.toLowerCase()] as const],
        ),
      ]),
    [machines, computers],
  );
  const stateOf = useCallback(
    ({ environmentId }: Place) => (environmentId === undefined ? undefined : asleep.get(environmentId)),
    [asleep],
  );
  const shared = useMemo(() => sharedFiles(files ?? NO_FILES), [files]);

  const first = places[0]?.key ?? "";
  const unfoldedFirst = useMemo(() => new Set([folderKey(first, "")]), [first]);
  const { names: unfolded, set: setUnfolded } = useViewSet("unfolded", unfoldedFirst);
  // One that sleeps is folded meanwhile, and unfolds again when it wakes.
  const open = useMemo(
    () => openFolders(places, unfolded).filter(({ place }) => stateOf(place) === undefined),
    [places, unfolded, stateOf],
  );
  const there = useMemo(
    () =>
      open.flatMap(({ place, path }) =>
        place.at === null
          ? []
          : [{ row: { place, path, isFolder: true }, place: place.at, path, isTold: isTold(place) }],
      ),
    [open],
  );
  const answers = useFolders(projectId, there, shown);
  const folders = useMemo(
    (): ReadonlyMap<string, FolderState> =>
      new Map([
        ...there.map(({ row }, index): readonly [string, FolderState] => [
          treePathOf(row),
          { folder: answers[index]?.data, error: answers[index]?.error?.message },
        ]),
        ...open
          .filter(({ place }) => place.at === null)
          .map((row): readonly [string, FolderState] => [
            treePathOf(row),
            { folder: sharedFolder(shared, row.path), error: undefined },
          ]),
      ]),
    [there, answers, open, shared],
  );

  /** The checkouts in which something can have changed that is in sight. */
  const looked = useMemo(
    () => open.flatMap(({ place, path }) => (path === "" && isTold(place) ? [place] : [])),
    [open],
  );
  const detailOf = useCallback(
    (treePath: string): Detail | undefined => {
      const row = rowAt(places, treePath);
      if (row === undefined) {
        return undefined;
      }
      const { place, path, isFolder } = row;
      const state = folders.get(treePath);
      const all = state?.folder?.isCut === true ? [`first ${count.format(state.folder.entries.length)}`] : [];
      if (path === "") {
        const isMain =
          place.own?.isMain === true &&
          places.some(({ own }) => own !== undefined && own !== place.own && own.environmentId === place.environmentId);
        const said = [isMain ? "main" : undefined, place.environment, stateOf(place), ...all].filter(
          (one) => one !== undefined,
        );
        const title = state?.error ?? (place.at === null ? undefined : place.folder);
        return said.length === 0 ? undefined : { text: said.join(" · "), ...(title === undefined ? {} : { title }) };
      }
      if (isFolder) {
        return all[0] === undefined ? undefined : { text: all[0] };
      }
      const size = place.at === null ? shared.get(path)?.size : undefined;
      return size === undefined ? undefined : { text: FileSize.say(size) };
    },
    [places, folders, shared, stateOf],
  );

  /** Why a folder is not shown, by its path in the tree. */
  const errorOf = (treePath: string) => answers[there.findIndex(({ row }) => treePathOf(row) === treePath)]?.error;

  return { labels, shared, stateOf, folders, errorOf, looked, detailOf, setUnfolded };
}
