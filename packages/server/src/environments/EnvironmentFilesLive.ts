import type { ExecutionEnv, FileInfo } from "@earendil-works/pi-durable/env";
import type { FileEntry } from "@loft/domain/FilePlace";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import { EnvironmentFiles, FileFailed } from "./EnvironmentFiles.ts";
import { EnvironmentPrograms } from "./EnvironmentPrograms.ts";
import { onFiles } from "./onFiles.ts";
import { fromPi } from "./pi.ts";

const entryOf = ({ name, kind, size, mtimeMs }: FileInfo): FileEntry => ({
  name,
  // What a link leads to is not known here, or is neither a file nor a folder.
  kind: kind === "directory" ? "directory" : "file",
  size: kind === "symlink" ? 0 : size,
  modifiedAt: mtimeMs,
});

/** What a link leads to, by the link's own name; the link itself where that cannot be told. */
const followed = (env: ExecutionEnv, info: FileInfo) =>
  info.kind !== "symlink"
    ? Effect.succeed(entryOf(info))
    : onFiles((context) => env.canonicalPath(info.path, context)).pipe(
        Effect.flatMap((path) => onFiles((context) => env.fileInfo(path, context))),
        Effect.map((target) => ({ ...entryOf(target), name: info.name })),
        Effect.orElseSucceed(() => entryOf(info)),
      );

/** What is read or written of a large file at once. */
const PIECE = 2 * 1024 * 1024;

/** Links that are followed at once, and in one folder: some have thousands of them. */
const LINKS_AT_ONCE = 16;
const MOST_LINKS = 200;

/** Folders of what others wrote, which is found only by who names them. */
const DEFERRED = ["node_modules", ".cache", ".npm", ".cargo", ".rustup", ".local", ".venv", "*.app"];

// SetAccessControl writes only sections marked as changed. Copy the DACL, not the owner or group.
const COPY_ACCESS = [
  "$ErrorActionPreference = 'Stop'",
  "$acl = [IO.File]::GetAccessControl($env:LOFT_TARGET, 'Access')",
  "$acl.SetSecurityDescriptorBinaryForm($acl.GetSecurityDescriptorBinaryForm(), 'Access')",
  "[IO.File]::SetAccessControl($env:LOFT_BESIDE, $acl)",
].join("; ");

export const makeEnvironmentFiles = Effect.fn("makeEnvironmentFiles")(function* () {
  const { opened: openedAt, files } = yield* EnvironmentConnections;
  const { printedBy, print } = yield* EnvironmentPrograms;
  const random = yield* SecureRandom.SecureRandom;

  const openFile: EnvironmentFiles["Service"]["openFile"] = Effect.fn("EnvironmentFiles.openFile")(
    function* (environment, path, maxSize) {
      const env = yield* files(environment);
      const reader = yield* Effect.acquireRelease(
        onFiles((context) => env.openBinaryReader(path, undefined, context)),
        (opened) => Effect.ignore(fromPi("files", (context) => opened.close(context))),
      );
      const { size, mtimeMs: modifiedAt } = yield* onFiles((context) => reader.info(context));
      const full = yield* onFiles((context) => env.absolutePath(path, context));
      if (size > maxSize) {
        return yield* new FileFailed({ message: `${path} is larger than ${Math.floor(maxSize / 1024 / 1024)} MB` });
      }
      if (size === 0) {
        // Those that a system makes up as they are read say so too.
        const bytes = yield* onFiles((context) => env.readBinaryFile(path, context));
        return { ...ByteSource.fromBytes(bytes), path: full, modifiedAt };
      }
      return {
        size,
        path: full,
        modifiedAt,
        read: (offset, length) =>
          length === 0
            ? Stream.empty
            : Stream.range(0, Math.ceil(length / PIECE) - 1).pipe(
                Stream.mapEffect(
                  Effect.fnUntraced(function* (number) {
                    const from = number * PIECE;
                    const wanted = Math.min(PIECE, length - from);
                    const bytes = yield* onFiles((context) => reader.read(offset + from, wanted, context));
                    return bytes.length === wanted
                      ? bytes
                      : yield* new FileFailed({ message: `${path} became shorter while it was read` });
                  }),
                ),
              ),
      };
    },
  );

  const writeFile: EnvironmentFiles["Service"]["writeFile"] = Effect.fn("EnvironmentFiles.writeFile")(
    function* (environment, path, file) {
      const env = yield* files(environment);
      if (file.size <= PIECE) {
        const bytes = yield* Stream.mkUint8Array(ByteSource.content(file));
        return yield* onFiles((context) => env.writeFile(path, bytes, context));
      }
      const asked = yield* onFiles((context) => env.absolutePath(path, context));
      // What is written to a link goes to the file that it leads to.
      const existing = yield* onFiles((context) => env.canonicalPath(asked, context)).pipe(
        Effect.catchTag(
          "FileFailed",
          Effect.fnUntraced(function* (failure) {
            const there = yield* Effect.orDie(fromPi("files", (context) => env.fileInfo(asked, context)));
            // Nothing is there yet. A link that leads nowhere is something, and is not to be replaced.
            return !there.ok && there.error.code === "not_found" ? undefined : yield* failure;
          }),
        ),
      );
      const target = existing ?? asked;
      const beside = `${target}.loft-${yield* random.uuidV4()}`;
      yield* Effect.gen(function* () {
        yield* onFiles((context) => env.writeFile(beside, new Uint8Array(), context));

        const { os } = yield* openedAt(environment);
        if (os !== "windows") {
          // While it is empty, as what comes may be private. macOS has the second `stat`.
          yield* printedBy(environment, [
            "sh",
            "-c",
            '[ ! -e "$1" ] || chmod "$(stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1")" "$2"',
            "sh",
            target,
            beside,
          ]);
        } else if (existing !== undefined) {
          const { exitCode, error } = yield* print(
            environment,
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", COPY_ACCESS],
            {
              cwd: "~",
              env: { LOFT_TARGET: target, LOFT_BESIDE: beside },
              timeout: Duration.seconds(30),
              maxSize: 1000,
            },
          );
          if (exitCode !== 0) {
            return yield* new FileFailed({ message: `Couldn't copy permissions from ${target}: ${error.trim()}` });
          }
        }

        yield* Stream.runForEach(ByteSource.inParts(ByteSource.content(file), PIECE), (bytes) =>
          onFiles((context) => env.appendFile(beside, bytes, context)),
        );
        yield* onFiles((context) => env.renameFile(beside, target, context));
      }).pipe(Effect.onError(() => Effect.ignore(onFiles((context) => env.remove(beside, { force: true }, context)))));
      return undefined;
    },
  );

  const filesAt: EnvironmentFiles["Service"]["filesAt"] = Effect.fn("EnvironmentFiles.filesAt")(
    function* (environment, path, most) {
      const env = yield* files(environment);
      const top = yield* onFiles((context) => env.canonicalPath(path, context));
      const { kind, size } = yield* onFiles((context) => env.fileInfo(top, context));
      const isFolder = kind === "directory";
      const found: Array<{ readonly at: string; readonly path: string; readonly size: number }> = [];
      const folders = isFolder ? [{ at: top, path: "" }] : [];
      let links = 0;
      if (!isFolder) {
        found.push({ at: top, path: "", size });
      }
      for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
        const { at, path: within } = folder;
        for (const entry of yield* onFiles((context) => env.listDir(at, context))) {
          const next = { at: entry.path, path: within === "" ? entry.name : `${within}/${entry.name}` };
          if (entry.kind === "directory") {
            folders.push(next);
          } else if (entry.kind === "symlink") {
            links += 1;
          } else {
            found.push({ ...next, size: entry.size });
          }
        }
        if (found.length > most || folders.length > most) {
          return yield* new FileFailed({ message: `${path} has more than ${most} files` });
        }
      }

      const { os } = yield* openedAt(environment);
      const programs =
        os === "windows"
          ? undefined
          : yield* printedBy(environment, ["find", top, "-type", "f", "-perm", "-100", "-print0"]);
      const executable = new Set(programs?.split("\0"));
      return {
        isFolder,
        links,
        files: found.map((file) => ({ path: file.path, size: file.size, isExecutable: executable.has(file.at) })),
      };
    },
  );

  const folder: EnvironmentFiles["Service"]["folder"] = Effect.fn("EnvironmentFiles.folder")(
    function* (environment, path, most) {
      const env = yield* files(environment);
      const { found, isDone } = yield* Effect.acquireUseRelease(
        onFiles((context) => env.openDirReader(path, context)),
        Effect.fnUntraced(function* (reader) {
          const all: Array<FileInfo> = [];
          let isAll = false;
          while (!isAll && all.length <= most) {
            const { entries, done } = yield* onFiles((context) => reader.next(1000, context));
            all.push(...entries);
            isAll = done;
          }
          return { found: all, isDone: isAll };
        }),
        (reader) => Effect.ignore(fromPi("files", (context) => reader.close(context))),
      );
      const shown = found.slice(0, most);
      const links = new Set(shown.filter(({ kind }) => kind === "symlink").slice(0, MOST_LINKS));
      const entries = yield* Effect.forEach(
        shown,
        (info) => (links.has(info) ? followed(env, info) : Effect.succeed(entryOf(info))),
        { concurrency: LINKS_AT_ONCE },
      );
      return { entries, isCut: !isDone || found.length > most };
    },
  );

  const entry: EnvironmentFiles["Service"]["entry"] = Effect.fn("EnvironmentFiles.entry")(
    function* (environment, path) {
      const env = yield* files(environment);
      const found = yield* Effect.orDie(fromPi("files", (context) => env.fileInfo(path, context)));
      if (found.ok) {
        return yield* followed(env, found.value);
      }
      const { code, message } = found.error;
      return code === "not_found" || code === "not_directory" ? undefined : yield* new FileFailed({ message });
    },
  );

  const openSearch: EnvironmentFiles["Service"]["openSearch"] = Effect.fn("EnvironmentFiles.openSearch")(
    function* (environment, path, most) {
      const env = yield* files(environment);
      const search = yield* Effect.acquireRelease(
        onFiles((context) => env.openFileSearch(path, { defer: DEFERRED, maxEntries: most }, context)),
        (opened) => Effect.ignore(fromPi("files", (context) => opened.close(context))),
      );
      return (text, limit) =>
        Effect.map(
          onFiles((context) => search.query(text, { limit }, context)),
          ({ matches, complete }) => ({
            paths: matches.filter(({ dir }) => !dir).map((match) => match.path),
            isWhole: complete,
          }),
        );
    },
  );

  const makeExecutable: EnvironmentFiles["Service"]["makeExecutable"] = Effect.fn("EnvironmentFiles.makeExecutable")(
    function* (environment, paths) {
      const { os } = yield* openedAt(environment);
      if (os === "windows" || paths.length === 0) {
        return;
      }
      const env = yield* files(environment);
      const full = yield* Effect.forEach(paths, (path) => onFiles((context) => env.absolutePath(path, context)));
      if ((yield* printedBy(environment, ["chmod", "+x", ...full])) === undefined) {
        return yield* new FileFailed({ message: "The files were copied, but could not be made executable" });
      }
    },
  );

  return EnvironmentFiles.of({ open: files, openFile, writeFile, filesAt, folder, entry, openSearch, makeExecutable });
});

export const EnvironmentFilesLive = Layer.effect(EnvironmentFiles, makeEnvironmentFiles());
