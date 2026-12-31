import { SetupFailed } from "@loft/plugin/server/Setup";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Tar from "effect/encoding/Tar";
import * as Zip from "effect/encoding/Zip";
import xz from "xz-decompress";

import { gunzipped } from "../site/gunzipped.ts";

// Loft unpacks it itself: a host may have no `unzip`, and its `tar` may know no `xz`.

const failed = (detail: string) => new SetupFailed({ detail });
const DAMAGED = failed("The file can't be unpacked. It may be damaged.");

/** How files begin, whatever they are called. */
const GZIP = [0x1f, 0x8b];
const XZ = [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00];
const ZIP = [0x50, 0x4b, 0x03, 0x04];
/** For Linux, and for macOS: one processor, or several. */
const PROGRAMS = [
  [0x7f, 0x45, 0x4c, 0x46],
  [0xcf, 0xfa, 0xed, 0xfe],
  [0xca, 0xfe, 0xba, 0xbe],
];
const SCRIPT = [0x23, 0x21];
const beginsWith = (bytes: Uint8Array, first: ReadonlyArray<number>) =>
  first.every((byte, index) => bytes[index] === byte);
const isBuilt = (bytes: Uint8Array) => PROGRAMS.some((first) => beginsWith(bytes, first));

const TAR_AT = 257;
const isTar = (bytes: Uint8Array) => new TextDecoder().decode(bytes.slice(TAR_AT, TAR_AT + 5)) === "ustar";

type Unread = Effect.Error<ReturnType<FileSystem.FileSystem["makeDirectory"]>> | Tar.TarError | Zip.ZipError;
/** What is in an archive of either kind. */
type Packed = Stream.Stream<
  {
    readonly header: { readonly path: string; readonly type: string };
    readonly body: Stream.Stream<Uint8Array, Unread>;
  },
  Unread
>;

const isFile = ({ header: { type } }: { readonly header: { readonly type: string } }) => type === "File";

interface Inside {
  readonly path: string;
  readonly first: Uint8Array;
}

/** Which of the files in an archive is the program: the one with its name, or the only one that was built. */
const programAmong = (all: ReadonlyArray<Inside>, name: string): string | undefined => {
  const baseOf = ({ path }: Inside) => path.slice(path.lastIndexOf("/") + 1);
  const can = all.filter(({ first }) => isBuilt(first) || beginsWith(first, SCRIPT));
  const built = can.filter(({ first }) => isBuilt(first));
  const [named = built.length === 1 ? built[0] : undefined] = [
    ...can.filter((one) => baseOf(one) === name),
    ...built.filter((one) => baseOf(one).startsWith(name)),
  ];
  return named?.path;
};

/** Has the program that is in a file, or is it, in a folder of its own. Answers where. */
export const unpackProgram = Effect.fn("unpackProgram")(
  function* (archive: string, folder: string, name: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const beginningOf = (file: string) => Stream.mkUint8Array(fs.stream(file, { bytesToRead: 512 }));
    const packed = yield* beginningOf(archive);
    const [whole, program] = [path.join(folder, "whole"), path.join(folder, "program")];

    const isXz = beginsWith(packed, XZ);
    const isPacked = isXz || beginsWith(packed, GZIP);
    if (isPacked) {
      const bytes = fs.stream(archive);
      const unpacked = isXz
        ? Stream.unwrap(
            Effect.map(Stream.toReadableStreamEffect(Stream.map(bytes, (one) => new Uint8Array(one))), (from) =>
              Stream.fromReadableStream({ evaluate: () => new xz.XzReadableStream(from), onError: () => DAMAGED }),
            ),
          )
        : gunzipped(bytes, () => DAMAGED);
      yield* Stream.run(unpacked, fs.sink(whole));
    }
    const file = isPacked ? whole : archive;
    const first = isPacked ? yield* beginningOf(whole) : packed;

    const isZip = beginsWith(first, ZIP);
    if (!isZip && !isTar(first)) {
      return isBuilt(first) || beginsWith(first, SCRIPT) ? file : yield* failed("The file is no program.");
    }
    const files = (): Packed =>
      isZip
        ? fs.stream(file).pipe(Stream.pipeThroughChannel(Zip.decode()), Stream.filter(isFile))
        : fs.stream(file).pipe(Stream.pipeThroughChannel(Tar.decode()), Stream.filter(isFile));
    const all = yield* files().pipe(
      Stream.mapEffect(({ header, body }) =>
        Effect.map(Stream.mkUint8Array(Stream.take(body, 1)), (some): Inside => ({
          path: header.path,
          first: some.slice(0, 4),
        })),
      ),
      Stream.runCollect,
    );
    const wanted = programAmong(all, name);
    if (wanted === undefined) {
      return yield* failed(`The file has no program called ${name} in it.`);
    }
    yield* files().pipe(
      Stream.filter(({ header }) => header.path === wanted),
      Stream.runForEach(({ body }) => Stream.run(body, fs.sink(program))),
    );
    return program;
  },
  Effect.catchTag(["TarError", "ZipError"], () => Effect.fail(DAMAGED)),
);
