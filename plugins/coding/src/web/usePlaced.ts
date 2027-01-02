import { loadedFrom } from "@loft/ui/patch";
import { useMemo } from "react";

import { useFiles } from "../client/coding.ts";
import { patchOf } from "../client/patchOf.ts";
import { placedIn } from "../client/reviewing.ts";
import type { Pending, Placed } from "../client/reviewing.ts";
import type { Pull } from "../contract/Forge.ts";

/** Where the comments of a review are in what is changed now; nothing while that has to be read first. */
export function usePlaced({ ref, commit }: Pick<Pull, "ref" | "commit">, comments: ReadonlyArray<Pending>) {
  const moved = comments.some((one) => one.commit !== commit);
  const { data: files } = useFiles(ref, commit, moved);
  return useMemo((): Placed | undefined => {
    if (moved && files === undefined) {
      return undefined;
    }
    const paths = new Set(comments.map(({ path }) => path));
    const loaded = new Map(
      (moved ? (files ?? []) : [])
        .filter(({ path }) => paths.has(path))
        .map((file) => [file.path, loadedFrom(file, { text: patchOf(file), isTooLong: file.patch === null })]),
    );
    return placedIn(comments, commit, loaded, files);
  }, [comments, commit, files, moved]);
}
