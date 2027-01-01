import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Random from "effect/Random";

import { BlobProblem } from "@loft/plugin/server/StorageKinds";
import type { BlobStore } from "@loft/plugin/server/StorageKinds";

type FileError = Effect.Error<ReturnType<FileSystem.FileSystem["readFile"]>>;

const problem = (error: FileError) =>
  new BlobProblem({
    reason: { _tag: error.reason._tag === "NotFound" ? "Missing" : "Unavailable" },
    detail: `The server's folder can't be used: ${error.message}`,
    cause: error,
  });

export const folderStore = (fs: FileSystem.FileSystem, root: string): BlobStore => {
  const at = (name: string) => `${root}/${name}`;
  /** What was written of it and is not whole, by this server or another one: each writes a file of its own. */
  const unfinished = Effect.fnUntraced(function* (name: string) {
    const folder = PosixPath.parent(at(name));
    const files = (yield* fs.exists(folder)) ? yield* fs.readDirectory(folder) : [];
    return files.filter((file) => file.startsWith(`${PosixPath.name(name)}.`)).map((file) => `${folder}/${file}`);
  });
  return {
    put: Effect.fn("folderStore.put")(
      function* (name, bytes) {
        yield* fs.makeDirectory(PosixPath.parent(at(name)), { recursive: true, mode: 0o700 });
        // One that was cut off must not be taken for whole.
        const file = `${at(name)}.${yield* Random.nextInt}.new`;
        yield* fs.writeFile(file, bytes, { mode: 0o600 });
        yield* fs.rename(file, at(name));
      },
      Effect.catchTag("PlatformError", problem),
      // The system goes on with a write that nobody waits for any more, and whoever gave it up and removed it would find
      // it there again.
      Effect.uninterruptible,
    ),
    get: (name) => Effect.catchTag(fs.readFile(at(name)), "PlatformError", problem),
    list: Effect.fn("folderStore.list")(
      function* (folder) {
        if (!(yield* fs.exists(at(folder)))) {
          return [];
        }
        const entries = yield* fs.readDirectory(at(folder), { recursive: true });
        const files = yield* Effect.filter(entries, (entry) =>
          Effect.map(fs.stat(at(`${folder}${entry}`)), ({ type }) => type === "File"),
        );
        // Windows has its own sign between folders, and names have ours.
        return files.map((entry) => `${folder}${entry.replaceAll("\\", "/")}`);
      },
      Effect.catchTag("PlatformError", problem),
    ),
    remove: (name) =>
      Effect.flatMap(unfinished(name), (files) =>
        Effect.forEach([at(name), ...files], (file) => fs.remove(file, { force: true }), { discard: true }),
      ).pipe(Effect.catchTag("PlatformError", problem)),
  };
};
