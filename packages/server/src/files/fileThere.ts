import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import type * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { EnvironmentFiles, FileFailed } from "../environments/EnvironmentFiles.ts";

export interface FileThere extends ByteSource.ByteSource<FileFailed | EnvironmentUnavailable> {
  /** In milliseconds since the epoch. */
  readonly modifiedAt: number;
}

/**
 * A file of an environment for somebody to look at, which wakes nothing. It is opened anew for each piece that is asked
 * for, so nobody has to hold it open. Nothing if there is none.
 */
export const fileThere = Effect.fnUntraced(function* (
  files: EnvironmentFiles["Service"],
  environment: Environment,
  path: string,
) {
  const entry = yield* files.entry(environment, path);
  if (entry?.kind !== "file") {
    return undefined;
  }
  const file: FileThere = {
    size: entry.size,
    modifiedAt: entry.modifiedAt,
    read: (offset, length) =>
      Stream.unwrap(
        Effect.map(files.openFile(environment, path, Number.MAX_SAFE_INTEGER), (opened) => opened.read(offset, length)),
      ),
  };
  return file;
});

/** Another one for other content, as far as size and time tell. */
export const versionOf = ({ size, modifiedAt }: Pick<FileThere, "size" | "modifiedAt">): string =>
  `${size}-${Math.floor(modifiedAt)}`;
