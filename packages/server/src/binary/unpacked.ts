import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { moveFolder } from "@loft/utils/moveFolder";
import { unpackBundle } from "../site/unpackBundle.ts";

// In the folder of programs are, by their names:
//   <id>               a bundle, whole
//   <id>.<pid>         says that this process runs from that bundle
//   <id>.<pid>.<any>   where this process unpacks it, and has put what it is about to delete
//   lock               held for a few renames, never while files are written or deleted

const LOCK = "lock";
/** Whoever has held it for this long was killed meanwhile. */
const LOCK_LASTS = 10_000;

const isNotPermitted = Schema.is(Schema.Struct({ code: Schema.Literal("EPERM") }));

/** Whether another process has this ID: one that had ours is gone, as with each start of a container. */
const isOther = (pid: number, own: number) =>
  Effect.try({
    try: () => pid !== own && process.kill(pid, 0),
    // It is there, and somebody else's.
    catch: isNotPermitted,
    // BOUNDARY: The process probe classifies every OS rejection above as a boolean, including EPERM.
  }).pipe(Effect.catch(Effect.succeed));

const takeLock = Effect.fnUntraced(function* (lock: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFile(lock, new Uint8Array(), { flag: "wx" }).pipe(
    Effect.tapError(() =>
      Effect.gen(function* () {
        const { mtime } = yield* fs.stat(lock);
        if (Option.isSome(mtime) && (yield* Clock.currentTimeMillis) - mtime.value.getTime() > LOCK_LASTS) {
          yield* fs.remove(lock);
        }
        // Gone by now.
      }).pipe(Effect.ignore),
    ),
    Effect.retry({
      while: ({ reason }) => reason._tag === "AlreadyExists",
      schedule: Schedule.spaced("20 millis"),
    }),
  );
});

/**
 * The folder with the bundle of this binary, unpacked if it is not there yet. It stays as long as the process `pid` runs.
 * Bundles of other binaries that no process runs from are deleted.
 */
export const unpacked = Effect.fn("unpacked")(function* (bundle: {
  readonly id: string;
  readonly archive: Uint8Array;
  readonly programs: string;
  readonly pid: number;
}) {
  const { id, archive, programs, pid } = bundle;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = path.join(programs, id);
  const lock = path.join(programs, LOCK);
  yield* fs.makeDirectory(programs, { recursive: true });

  const claim = Effect.gen(function* () {
    const names = (yield* fs.readDirectory(programs)).filter((name) => name !== LOCK);
    const own = yield* fs.makeTempDirectoryScoped({ directory: programs, prefix: `${id}.${pid}.` });
    const kept = new Set([id]);
    for (const name of names) {
      const [of = name, owner] = name.split(".");
      if (owner !== undefined && (yield* isOther(Number(owner), pid))) {
        kept.add(of).add(name);
      }
    }
    for (const name of names) {
      if (!kept.has(name)) {
        yield* fs.rename(path.join(programs, name), path.join(own, name));
      }
    }
    yield* fs.writeFile(path.join(programs, `${id}.${pid}`), new Uint8Array());
    return own;
  });

  yield* Effect.scoped(
    Effect.gen(function* () {
      const own = yield* Effect.acquireUseRelease(
        takeLock(lock),
        () => claim,
        () => Effect.ignore(fs.remove(lock)),
      );
      if (yield* fs.exists(folder)) {
        return;
      }
      const aside = path.join(own, "unpacked");
      yield* unpackBundle(Stream.succeed(archive), aside);
      yield* moveFolder(aside, folder).pipe(
        // Another start of the same binary was faster.
        Effect.catchTag("PlatformError", (error) =>
          Effect.flatMap(fs.exists(folder), (isThere) => (isThere ? Effect.void : Effect.fail(error))),
        ),
      );
    }),
  );
  return folder;
});
