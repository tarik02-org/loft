import { treeStatusOf } from "@loft/domain/changes";
import type { FolderState } from "@loft/domain/fileTree";
import type { ProjectId } from "@loft/domain/Project";
import type { ChangedFile } from "@loft/domain/Repository";
import { useEffect, useMemo, useRef } from "react";

import { treePathOf } from "#/files/filePlaces.ts";
import type { Place } from "#/files/filePlaces.ts";
import { useReadFoldersAgain } from "#/queries/environmentFiles.ts";

/** What became of a file, by its row in the tree. */
export interface TreeMark {
  readonly path: string;
  readonly status: ReturnType<typeof treeStatusOf> | "ignored";
}

/** What is not committed in a checkout. */
interface KnownChanges {
  readonly branch: string | null;
  readonly files: ReadonlyArray<ChangedFile>;
}

export interface MarksOf {
  /** The checkouts among the places, whose files are marked with what became of them. */
  readonly looked: ReadonlyArray<Place>;
  /** What is known of each of them, in the same order. */
  readonly changes: ReadonlyArray<{ readonly data: KnownChanges | undefined } | undefined>;
  readonly folders: ReadonlyMap<string, FolderState>;
}

export const treeMarksOf = ({ looked, changes, folders }: MarksOf): ReadonlyArray<TreeMark> => [
  ...looked.flatMap((place, index) =>
    (changes[index]?.data?.files ?? []).map((file) => ({
      path: treePathOf({ place, path: file.path, isFolder: false }),
      status: treeStatusOf(file),
    })),
  ),
  ...[...folders].flatMap(([path, { folder }]) =>
    (folder?.entries ?? [])
      .filter(({ isIgnored }) => isIgnored)
      .map(({ name, kind }) => ({
        path: `${path}${name}${kind === "directory" ? "/" : ""}`,
        status: "ignored" as const,
      })),
  ),
];

/** The marks of the tree. Folders are read again as those say that files have come or gone. */
export function useTreeMarks(projectId: ProjectId, { looked, changes, folders }: MarksOf): ReadonlyArray<TreeMark> {
  const readAgain = useReadFoldersAgain(projectId);
  const marks = useMemo(() => treeMarksOf({ looked, changes, folders }), [looked, changes, folders]);
  // What git says to be new or gone is the sign that folders have changed: nothing else tells of it.
  const seen = useRef(new Map<string, string>());
  useEffect(() => {
    for (const [index, place] of looked.entries()) {
      const { key, at } = place;
      const now = changes[index]?.data;
      if (now === undefined || at === null) {
        continue;
      }
      const said = JSON.stringify([
        now.branch,
        now.files.filter(({ kind }) => kind !== "Modified").map(({ path, kind }) => [path, kind]),
      ]);
      const before = seen.current.get(key);
      seen.current.set(key, said);
      if (before !== undefined && before !== said) {
        readAgain(at);
      }
    }
  }, [looked, changes, readAgain]);
  return marks;
}
