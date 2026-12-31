import type { FilePlace } from "@loft/domain/FilePlace";
import { useMemo } from "react";

import type { TreeFile } from "@loft/domain/fileTree";
import { fits } from "#/files/filePlaces.ts";
import type { Place } from "#/files/filePlaces.ts";
import type { FilesShown } from "#/files/fileRows.ts";
import { useFoundFiles } from "#/queries/environmentFiles.ts";

/** The files of all places that fit what is typed. Environments are asked only while they are `shown`. `stateOf` says of a place why it cannot be asked now. */
export function useFilesFound(
  { projectId, places, shared }: FilesShown,
  query: string,
  shown: boolean,
  stateOf: (place: Place) => string | undefined,
) {
  // The tree is filled by an effect, which goes by whether the files are the same ones.
  const searched = useMemo(
    () =>
      places.flatMap((place): ReadonlyArray<{ readonly place: Place; readonly at: FilePlace }> =>
        place.at === null || stateOf(place) !== undefined ? [] : [{ place, at: place.at }],
      ),
    [places, stateOf],
  );
  const answers = useFoundFiles(
    projectId,
    searched.map(({ at }) => at),
    query,
    shown,
  );
  const files = useMemo(
    (): ReadonlyArray<TreeFile> => [
      ...searched.flatMap(({ place }, index) =>
        (answers[index]?.data?.paths ?? []).map((path) => ({ path: `/${place.label}/${path}`, kind: "file" as const })),
      ),
      ...places
        .filter(({ at }) => at === null)
        .flatMap(({ label }) =>
          [...shared]
            .filter(([path, { kind }]) => kind !== "directory" && fits(path, query))
            .map(([path, { size }]) => ({ path: `/${label}/${path}`, kind: "file" as const, size })),
        ),
    ],
    [searched, answers, places, shared, query],
  );
  return {
    files,
    isLooking: answers.some(({ data, isFetching }) => isFetching || data?.isWhole === false),
    /** Those that did not answer, or were not asked. */
    missing: places.filter(
      (place) =>
        stateOf(place) !== undefined ||
        answers[searched.findIndex((one) => one.place === place)]?.error instanceof Error,
    ),
  };
}
