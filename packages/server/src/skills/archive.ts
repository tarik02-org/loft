import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";

import type { Entry, Tree } from "../git/Tree.ts";
import { ArchiveFailed } from "./error.ts";

/** A small archive can grow a thousand times as it is unpacked. */
const MAX_UNPACKED = 100 * 1024 * 1024;
const MAX_ENTRIES = 10_000;

const DIRECTORY_END = 0x06054b50;
const DIRECTORY_END_SIZE = 22;
const DIRECTORY_ENTRY = 0x02014b50;
const DIRECTORY_ENTRY_SIZE = 46;
const UNIX = 3;
const FILE_TYPE = 0o170000;
const SYMLINK = 0o120000;
const MAY_RUN = 0o100;

const decoder = new TextDecoder();

/**
 * The modes of files, which are only in the directory at the end of an archive: whether one is a program, or a link
 * whose content is where it leads. Archives made on Windows have none.
 */
function modesIn(bytes: Uint8Array): ReadonlyMap<string, number> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const modes = new Map<string, number>();
  let end = bytes.length - DIRECTORY_END_SIZE;
  while (end >= 0 && view.getUint32(end, true) !== DIRECTORY_END) {
    end -= 1;
  }
  if (end < 0) {
    return modes;
  }
  let at = view.getUint32(end + 16, true);
  while (at + DIRECTORY_ENTRY_SIZE <= end && view.getUint32(at, true) === DIRECTORY_ENTRY) {
    const from = at + DIRECTORY_ENTRY_SIZE;
    const next = from + view.getUint16(at + 28, true);
    if (view.getUint8(at + 5) === UNIX) {
      modes.set(decoder.decode(bytes.subarray(from, next)), view.getUint32(at + 38, true) >>> 16);
    }
    at = next + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return modes;
}

/** What a Mac puts beside files, which is not part of any skill. */
const isLeftover = (path: string) => /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|\._[^/]*$)/.test(path);

/** A browser that uploads a folder does not tell which files are programs, so their first line does. */
export const startsAsProgram = (bytes: Uint8Array): boolean => decoder.decode(bytes.subarray(0, 2)) === "#!";

/** The files of an uploaded archive. */
export const readArchive = Effect.fn("readArchive")(
  function* (archive: Uint8Array) {
    const modes = modesIn(archive);
    const entries: Array<Entry> = [];
    const contents = new Map<string, Uint8Array>();
    let left = MAX_UNPACKED;
    yield* Stream.succeed(archive).pipe(
      Stream.pipeThroughChannel(Zip.decode()),
      Stream.runForEach(
        Effect.fnUntraced(function* ({ header: { path, type }, body }) {
          const bytes = yield* body.pipe(
            Stream.limitBytes<ArchiveFailed | Zip.ZipError, never>(left, () =>
              Stream.fail(new ArchiveFailed({ reason: "TooLarge" })),
            ),
            Stream.mkUint8Array,
          );
          left -= bytes.length;
          if (type === "Directory" || isLeftover(path)) {
            return;
          }
          if (entries.length === MAX_ENTRIES) {
            return yield* new ArchiveFailed({ reason: "TooManyFiles" });
          }
          const mode = modes.get(path) ?? 0;
          const id = String(entries.length);
          contents.set(id, bytes);
          entries.push({
            path,
            id,
            kind: (mode & FILE_TYPE) === SYMLINK ? "link" : "file",
            isExecutable: (mode & MAY_RUN) !== 0 || startsAsProgram(bytes),
          });
        }),
      ),
    );
    const tree: Tree<never> = {
      entries,
      measure: () => Effect.succeed(new Map([...contents].map(([id, { length }]) => [id, length]))),
      read: () => Effect.succeed(contents),
    };
    return tree;
  },
  Effect.catchTag("ZipError", () => Effect.fail(new ArchiveFailed({ reason: "Unreadable" }))),
);
