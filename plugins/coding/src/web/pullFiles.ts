import type { Loaded } from "@loft/domain/changes";
import { loadedFrom } from "@loft/ui/patch";

import type { FileRef, PullFile, RepositoryRef } from "../contract/Forge.ts";
import { patchOf } from "../client/patchOf.ts";

/** Where files are with some changes: in a repository, as of this commit. */
export type FilesAt = RepositoryRef & Pick<FileRef, "commit">;

/** The changes of files as they are drawn, by their paths. `commit` is what they are of. */
export const loadedOf = (files: ReadonlyArray<PullFile>, commit: string): ReadonlyMap<string, Loaded> =>
  new Map(
    files.map((file) => {
      const text = patchOf(file);
      const made = loadedFrom(file, { text, isTooLong: file.patch === null && file.kind !== "Renamed" });
      return [file.path, { ...made, source: `${file.blob ?? commit}\n${text}` }];
    }),
  );

/** Where one of them is as a whole: one that is deleted, as it was before. */
export function fileAt({ accountId, repository, commit }: FilesAt, path: string, file: PullFile | undefined): FileRef {
  return {
    accountId,
    repository,
    commit: file?.commit ?? commit,
    path,
    ...(file?.blob === undefined ? {} : { blob: file.blob }),
  };
}
