import { err, ExecutionError, FileError, LineScanner, ok } from "@earendil-works/pi-durable/env";
import type { BinaryReader, ExecutionEnv, FileErrorCode, FileInfo, Result } from "@earendil-works/pi-durable/env";
import { MAX_READ_SIZE } from "@loft/domain/WorkspaceFile";
import type { FileProblem, WorkspaceFile } from "@loft/domain/WorkspaceFile";
import * as PosixPath from "@loft/utils/PosixPath";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Services from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { toPi } from "./pi.ts";

/** Files the server keeps, as far as Pi's file tools need them. Paths are absolute. */
interface KeptFiles {
  /** Equal for equal files: changes to the same file wait for each other. */
  readonly id: string;
  /** Where relative paths and `~` start. */
  readonly home: string;
  readonly normalize: (path: string, from: string) => string;
  readonly stat: (path: string) => Effect.Effect<WorkspaceFile, FileProblem>;
  /** To read it a piece at a time. */
  readonly open: (path: string) => Effect.Effect<ByteSource.ByteSource<FileProblem>, FileProblem>;
  readonly read: (path: string) => Effect.Effect<Uint8Array, FileProblem>;
  /** Creates the folders it needs. */
  readonly write: (path: string, bytes: Uint8Array) => Effect.Effect<void, FileProblem>;
}

const CODES: Partial<Record<FileProblem["code"], FileErrorCode>> = {
  ENOENT: "not_found",
  ENOTDIR: "not_directory",
  EISDIR: "is_directory",
  EROFS: "permission_denied",
};

const infoOf = ({ path, kind, size, modifiedAt }: WorkspaceFile): FileInfo => ({
  name: PosixPath.name(path),
  path,
  kind,
  size,
  mtimeMs: modifiedAt,
});

const unsupported = (): Promise<Result<never, FileError>> =>
  Promise.resolve(err(new FileError("not_supported", "Files of the workspace have no such operation")));

type Context = Parameters<ExecutionEnv["fileInfo"]>[1];
type Answer = <A, B>(
  effect: Effect.Effect<A, FileProblem>,
  context: Context,
  value: (found: A) => B,
) => Promise<Result<B, FileError>>;

/** What is written here is read at once as it is opened, so all pieces are of one moment. Attachments never change. */
const readerOf = (info: FileInfo, file: ByteSource.ByteSource<FileProblem>, answer: Answer): BinaryReader => ({
  info: () => Promise.resolve(ok(info)),
  read: (offset, length, context) => {
    const wanted = Math.max(0, Math.min(length, file.size - offset));
    return wanted > MAX_READ_SIZE
      ? Promise.resolve(err(new FileError("invalid", "It is too large to be read at once", info.path)))
      : answer(Stream.mkUint8Array(file.read(Math.min(offset, file.size), wanted)), context, (bytes) => bytes);
  },
  scanLines: ({ startLine, endLine }, context) => {
    const scanner = new LineScanner(startLine, endLine);
    const scan = Stream.runForEach(ByteSource.content(file), (bytes) =>
      Effect.sync(() => {
        scanner.push(bytes);
      }),
    );
    return answer(scan, context, () => scanner.finish());
  },
  close: () => Promise.resolve(),
});

/** Files the server keeps, for Pi's `read`, `write` and `edit`. Scripts run on them another way. */
export function openKept(files: KeptFiles): ExecutionEnv {
  const run = toPi(Services.empty());
  const absolute = (path: string) =>
    files.normalize(PosixPath.expandHome(path.replace(/^file:\/\//, ""), files.home), files.home);
  const answer: Answer = <A, B>(
    effect: Effect.Effect<A, FileProblem>,
    context: Context,
    value: (found: A) => B,
  ): Promise<Result<B, FileError>> =>
    run(
      Effect.match(effect, {
        onSuccess: (found) => ok<B, FileError>(value(found)),
        onFailure: ({ code, message, path }) =>
          err<B, FileError>(new FileError(CODES[code] ?? "invalid", message, path)),
      }),
      context,
    );

  return {
    id: files.id,
    cwd: files.home,
    absolutePath: (path) => Promise.resolve(ok(absolute(path))),
    joinPath: ([first = "", ...rest]) => Promise.resolve(ok(files.normalize([first, ...rest].join("/"), files.home))),
    canonicalPath: (path, context) => answer(files.stat(absolute(path)), context, (found) => found.path),
    exists: (path, context) =>
      answer(
        files.stat(absolute(path)).pipe(
          Effect.as(true),
          Effect.catchTag("FileProblem", (error) =>
            CODES[error.code] === "not_found" ? Effect.succeed(false) : Effect.fail(error),
          ),
        ),
        context,
        (isThere) => isThere,
      ),
    fileInfo: (path, context) => answer(files.stat(absolute(path)), context, infoOf),
    readBinaryFile: (path, context) => answer(files.read(absolute(path)), context, (bytes) => bytes),
    readTextFile: (path, context) =>
      answer(files.read(absolute(path)), context, (bytes) => new TextDecoder().decode(bytes)),
    openBinaryReader: (path, _options, context) =>
      answer(Effect.all([files.stat(absolute(path)), files.open(absolute(path))]), context, ([found, file]) =>
        readerOf(infoOf(found), file, answer),
      ),
    writeFile: (path, content, context) =>
      answer(
        files.write(absolute(path), typeof content === "string" ? new TextEncoder().encode(content) : content),
        context,
        () => undefined,
      ),
    openTextLineReader: unsupported,
    readTextLines: unsupported,
    appendFile: unsupported,
    truncateFile: unsupported,
    flushFile: unsupported,
    flushDir: unsupported,
    renameFile: unsupported,
    listDir: unsupported,
    openDirReader: unsupported,
    watch: unsupported,
    createDir: unsupported,
    remove: unsupported,
    createTempDir: unsupported,
    createTempFile: unsupported,
    exec: () => Promise.resolve(err(new ExecutionError("shell_unavailable", "Files of the workspace run no commands"))),
    cleanup: () => Promise.resolve(),
  };
}
