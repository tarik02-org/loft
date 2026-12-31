import { RepositoryProblem } from "@loft/domain/Repository";
import type { ChangedFile, RepositoryId } from "@loft/domain/Repository";
import { asking } from "@loft/plugin/client/ask";
import type { Loaded, LoadedFrom } from "@loft/domain/changes";
import type { Reason } from "@loft/utils/Reason";
import { useQueries } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { PATCH } from "./changes.ts";
import type { WantedChanges } from "./changes.ts";
import { WHY_NO_TEXT, useCoding } from "./coding.ts";
import type { Coding } from "./coding.ts";

/** Brings what reads patches, which only who looks at changes needs. */
export type LoadReader = Effect.Effect<LoadedFrom, Reason>;

const readPatch = Effect.fnUntraced(function* (
  { client }: Coding,
  checkoutId: RepositoryId,
  wanted: WantedChanges,
  file: ChangedFile,
  loadReader: LoadReader,
  isWhole = false,
) {
  const { path, from } = file;
  const [loadedFrom, patch] = yield* Effect.all(
    [loadReader, client.patch({ checkoutId, ...wanted, path, isWhole, ...(from === null ? {} : { from }) })],
    { concurrency: "unbounded" },
  );
  return { path, ...loadedFrom(file, patch) };
});

const readWholePatch = Effect.fnUntraced(function* (...asked: Parameters<typeof readPatch>) {
  const { diff, remark } = yield* readPatch(...asked);
  return diff.hunks.length === 0
    ? yield* new RepositoryProblem({ detail: remark === "Not text" ? WHY_NO_TEXT.noText : WHY_NO_TEXT.large })
    : { now: diff.additionLines.join(""), before: diff.deletionLines.join("") };
});
const isGone = new RepositoryProblem({ detail: "It has no changes any more." });

/** Reads a file with all its lines, as Git has it now in the environment. */
export function useReadWholePatch(
  checkoutId: RepositoryId,
  wanted: WantedChanges,
  files: ReadonlyArray<ChangedFile>,
  loadReader: LoadReader,
) {
  const coding = useCoding();
  return (path: string) => {
    const file = files.find((one) => one.path === path);
    return file === undefined
      ? Effect.fail(isGone)
      : readWholePatch(coding, checkoutId, wanted, file, loadReader, true);
  };
}

interface Patches {
  readonly loaded: ReadonlyMap<string, Loaded>;
  /** Why those of single files could not be read. */
  readonly errors: ReadonlyMap<string, string>;
  readonly isFetching: boolean;
  readonly refetch: () => void;
}

/** The changes of these files, by their paths. */
export function usePatches(
  checkoutId: RepositoryId,
  wanted: WantedChanges,
  files: ReadonlyArray<ChangedFile>,
  shown: boolean,
  loadReader: LoadReader,
): Patches {
  const coding = useCoding();
  return useQueries({
    queries: files.map((file) => ({
      queryKey: [...PATCH, checkoutId, wanted, file.path, file.kind, file.from],
      queryFn: asking(() => readPatch(coding, checkoutId, wanted, file, loadReader)),
      enabled: shown,
      refetchInterval: 8000,
      retry: false,
    })),
    combine: (results) => ({
      loaded: new Map(results.flatMap(({ data }) => (data === undefined ? [] : [[data.path, data]]))),
      errors: new Map(
        results.flatMap(({ error, data }, index) =>
          error === null || data !== undefined ? [] : [[files[index]?.path ?? "", error.message]],
        ),
      ),
      isFetching: results.some((result) => result.isFetching),
      refetch: () => {
        for (const result of results) {
          void result.refetch();
        }
      },
    }),
  });
}
