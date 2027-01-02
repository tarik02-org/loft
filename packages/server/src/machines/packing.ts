import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Bytes from "effect/Bytes";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { BlobProblem } from "@loft/plugin/server/StorageKinds";
import type { FileFailed } from "../environments/EnvironmentFiles.ts";
import { onFiles } from "../environments/onFiles.ts";
import { fromPi } from "../environments/pi.ts";
import type { Workplace } from "../environments/workplaces.ts";

const LONG = Duration.minutes(60);
/** What is read or written of the archive at once. */
const PIECE = 2 * 1024 * 1024;

const failed = (what: string) => (detail: string, cause?: BlobProblem | FileFailed) =>
  new ProviderError({
    reason: "Unavailable",
    detail: `${what}: ${detail.trim() || "unknown reason"}`,
    ...(cause === undefined ? {} : { cause }),
  });
export const notStored = failed("Couldn't archive its folders");
export const notBack = failed("Its archive can't be read");

const placeIn = ({ pathOf }: Workplace) => {
  const dir = pathOf("~/.cache/loft");
  return { dir, archive: `${dir}/archive.tar.gz` };
};
const removed = ({ files }: Workplace, path: string) =>
  onFiles((context) => files.remove(path, { force: true }, context));

/** Others, such as those of BSD and BusyBox, take other options, and end with 1 for every error. */
const isGnuTar = ({ run }: Workplace) => Effect.map(run(["tar", "--version"]), ({ text }) => text.includes("GNU"));

/** Its template may name one by now that it was not made with. */
export const isThere = ({ files, pathOf }: Workplace, folder: string) =>
  onFiles((context) => files.exists(pathOf(folder), context)).pipe(
    Effect.catchTag("FileFailed", (error) => Effect.fail(notStored(error.message, error))),
  );

/** Packs a folder of a machine into one file there, and answers how to read that, once all of it could be read there. */
export const packFolder = Effect.fn("packFolder")(
  function* (at: Workplace, folder: string) {
    const { files, run } = at;
    const { dir, archive } = placeIn(at);
    const target = at.pathOf(folder);
    yield* run(["mkdir", "-p", "--", dir]);
    // The archive is within a folder that is the whole home, or more, and does not go into itself.
    const top = (yield* onFiles((context) => files.canonicalPath(target, context))).replace(/\/$/, "");
    const own = archive.replace(dir, yield* onFiles((context) => files.canonicalPath(dir, context)));
    const without = own.startsWith(`${top}/`) ? [`--exclude=.${own.slice(top.length)}`] : [];
    const packed = yield* run(["tar", "-czf", archive, ...without, "-C", target, "."], LONG);
    // GNU's `tar` ends with 1 if something changed while it read, which is no reason to keep nothing.
    const isPacked = packed.exitCode === 0 || (packed.exitCode === 1 && (yield* isGnuTar(at)));
    // It reads all of it, and prints nothing.
    const checks = [
      ["gzip", "-t", archive],
      ["tar", "-tzf", archive, "--exclude=*"],
    ];
    const isWhole =
      isPacked && (yield* Effect.forEach(checks, (check) => run(check, LONG))).every(({ exitCode }) => exitCode === 0);
    if (!isWhole) {
      yield* removed(at, archive);
      return yield* notStored(packed.error);
    }
    const { size } = yield* onFiles((context) => files.fileInfo(archive, context));
    const read = Effect.fnUntraced(
      function* (offset: number, length: number) {
        const reader = yield* Effect.acquireRelease(
          onFiles((context) => files.openBinaryReader(archive, undefined, context)),
          (opened) => Effect.ignore(fromPi("files", (context) => opened.close(context))),
        );
        const starts = Array.from({ length: Math.ceil(length / PIECE) }, (_, number) => number * PIECE);
        const pieces = yield* Effect.forEach(starts, (from) =>
          onFiles((context) => reader.read(offset + from, Math.min(PIECE, length - from), context)),
        );
        const bytes = Bytes.concat(pieces);
        return bytes.length === length ? bytes : yield* notStored("the archive became shorter while it was read");
      },
      Effect.scoped,
      Effect.catchTag("FileFailed", (error) => Effect.fail(notStored(error.message, error))),
    );
    return { size, read, forget: Effect.ignore(removed(at, archive)) };
  },
  Effect.catchTag("FileFailed", (error) => Effect.fail(notStored(error.message, error))),
);

/** Brings an archive of a folder into a machine, and unpacks it over what is there. */
export const unpackFolder = Effect.fn("unpackFolder")(
  function* (at: Workplace, folder: string, content: Stream.Stream<Uint8Array, ProviderError>) {
    const { files, run } = at;
    const { archive } = placeIn(at);
    const target = at.pathOf(folder);
    yield* onFiles((context) => files.writeFile(archive, new Uint8Array(), context));
    yield* Stream.runForEach(ByteSource.inParts(content, PIECE), (bytes) =>
      onFiles((context) => files.appendFile(archive, bytes, context)),
    );
    yield* run(["mkdir", "-p", "--", target]);
    // Without `P`, GNU's puts off links with `..`, and then compares the inode of each folder before it gives it its mode
    // and owner. OverlayFS changes these numbers, so large archives failed. Without `p`, it takes some modes away.
    const options = (yield* isGnuTar(at)) ? "-xzpPf" : "-xzf";
    const unpacked = yield* run(["tar", options, archive, "-C", target], LONG);
    if (unpacked.exitCode !== 0) {
      return yield* notBack(unpacked.error);
    }
    return yield* removed(at, archive);
  },
  Effect.catchTag("FileFailed", (error) => Effect.fail(notBack(error.message, error))),
);
