import type * as Project from "@loft/domain/Project";
import type { FileProblem } from "@loft/domain/WorkspaceFile";
import {
  ATTACHMENTS,
  MAX_FILE_SIZE,
  MAX_FILES,
  MAX_READ_SIZE,
  MAX_TOTAL_SIZE,
  SKILLS,
} from "@loft/domain/WorkspaceFile";
import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import * as ByteSource from "@loft/utils/ByteSource";
import * as PosixPath from "@loft/utils/PosixPath";
import { Attachments } from "./Attachments.ts";
import { makeFileCipher } from "./FileCipher.ts";
import { stepsTo } from "./paths.ts";
import { WorkspaceFiles } from "./WorkspaceFiles.ts";
import type { WriteOptions } from "./WorkspaceFiles.ts";
import { WorkspaceFileStore } from "./WorkspaceFileStore.ts";
import { FOLDER_MODE, makeWorkspaceEntries, problem, ROOTS, writable } from "./workspaceEntries.ts";
import { WorkspaceFileStoreLive } from "./WorkspaceFileStoreLive.ts";

const FILE_MODE = 0o644;

export const makeWorkspaceFiles = Effect.fn("makeWorkspaceFiles")(function* () {
  const files = yield* WorkspaceFileStore;
  const atomically = yield* makeAtomically();
  const random = yield* SecureRandom.SecureRandom;
  const attachments = yield* Attachments;
  const cipher = yield* makeFileCipher();
  const { all, attached, skillFiles, resolve, existing, childrenOf } = yield* makeWorkspaceEntries();

  /** One change at a time in a project: what it was decided by is still so when it is written. */
  const changing =
    (id: Project.ProjectId) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.andThen(files.hold(id), effect).pipe(atomically, orDieAway);

  const checkSpace = Effect.fnUntraced(function* (id: Project.ProjectId, path: string, size: number) {
    const used = yield* ask(files.takenBeside(id, path));
    if (used.size + size > MAX_TOTAL_SIZE || used.count >= MAX_FILES) {
      return yield* problem("ENOSPC", path);
    }
    return undefined;
  });

  const put = Effect.fnUntraced(function* (
    id: Project.ProjectId,
    path: string,
    entry: { readonly mode: number } & (
      | { readonly kind: "directory" }
      | { readonly kind: "symlink"; readonly target: string }
      | { readonly kind: "file"; readonly bytes: Uint8Array }
    ),
  ) {
    const { mode, kind } = entry;
    const size = entry.kind === "file" ? entry.bytes.length : 0;
    yield* checkSpace(id, path, size);
    const fileId = yield* random.uuidV4();
    const content = entry.kind === "file" ? yield* cipher.seal(id, fileId, entry.bytes) : null;
    const target = entry.kind === "symlink" ? entry.target : null;
    yield* ask(files.put(id, { id: fileId, path, kind, mode, size, content, target }));
  });

  const contentOf = Effect.fnUntraced(function* (id: Project.ProjectId, path: string) {
    const row = yield* ask(files.content(id, path));
    return row === undefined || row.content === null
      ? yield* problem("ENOENT", path)
      : yield* cipher.open(id, row.id, row.content);
  });

  const makeFolder = Effect.fnUntraced(function* (
    id: Project.ProjectId,
    asked: string,
    { parents, mode = FOLDER_MODE }: { readonly parents: boolean; readonly mode?: number },
  ) {
    if (parents) {
      for (const step of stepsTo(PosixPath.normalize(asked))) {
        const { path, entry } = yield* resolve(id, step, true);
        if (entry === undefined) {
          yield* writable(path, asked);
          yield* put(id, path, { kind: "directory", mode });
        } else if (entry.kind !== "directory") {
          return yield* problem(step === PosixPath.normalize(asked) ? "EEXIST" : "ENOTDIR", asked);
        }
      }
      return undefined;
    }
    const { path, entry } = yield* resolve(id, asked, false);
    if (entry !== undefined) {
      return yield* problem("EEXIST", asked);
    }
    yield* writable(path, asked);
    return yield* put(id, path, { kind: "directory", mode });
  });

  const open = Effect.fn("WorkspaceFiles.open")(function* (id: Project.ProjectId, asked: string) {
    const { path, kind } = yield* existing(id, asked, true);
    if (kind !== "file") {
      return yield* problem("EISDIR", asked);
    }
    if (PosixPath.isWithin(path, SKILLS)) {
      const file = (yield* skillFiles(id)).get(path);
      return ByteSource.fromBytes(
        (file === undefined ? undefined : yield* file.read) ?? (yield* problem("ENOENT", asked)),
      );
    }
    const attachment = PosixPath.isWithin(path, ATTACHMENTS) ? (yield* attached(id)).get(path) : undefined;
    if (attachment === undefined) {
      return ByteSource.fromBytes(yield* contentOf(id, path));
    }
    const broken = () => problem("EIO", asked);
    const file = yield* attachments.open(attachment.id).pipe(
      Effect.catchTags({
        NotFound: () => Effect.fail(problem("ENOENT", asked)),
        BlobProblem: () => Effect.fail(broken()),
        EnvironmentUnavailable: () => Effect.fail(broken()),
        FileFailed: () => Effect.fail(broken()),
      }),
    );
    const opened: ByteSource.ByteSource<FileProblem> = {
      size: file.size,
      read: (offset, length) =>
        Stream.catchTag(file.read(offset, length), ["BlobProblem", "EnvironmentUnavailable", "FileFailed"], () =>
          Stream.fail(broken()),
        ),
    };
    return opened;
  });

  const allInFiles = Effect.fn("WorkspaceFiles.all")(all);
  const stat: WorkspaceFiles["Service"]["stat"] = Effect.fn("WorkspaceFiles.stat")(
    (id, path, { follow } = { follow: true }) => existing(id, path, follow),
  );

  const list: WorkspaceFiles["Service"]["list"] = Effect.fn("WorkspaceFiles.list")(function* (id, path) {
    const folder = yield* existing(id, path, true);
    return folder.kind === "directory" ? yield* childrenOf(id, folder.path) : yield* problem("ENOTDIR", path);
  });

  const read: WorkspaceFiles["Service"]["read"] = Effect.fn("WorkspaceFiles.read")(function* (id, path) {
    const file = yield* open(id, path);
    return file.size > MAX_READ_SIZE
      ? yield* problem("EFBIG", path)
      : yield* Stream.mkUint8Array(ByteSource.content(file));
  });

  const write: WorkspaceFiles["Service"]["write"] = Effect.fn("WorkspaceFiles.write")(
    function* (id, asked, bytes, { how = "replace", mode }: WriteOptions = {}) {
      const { path, entry } = yield* resolve(id, asked, how !== "create");
      yield* writable(path, asked);
      if (entry !== undefined && (how === "create" || entry.kind !== "file")) {
        return yield* problem(how === "create" ? "EEXIST" : "EISDIR", asked);
      }
      const before = how === "append" && entry !== undefined ? yield* contentOf(id, path) : new Uint8Array();
      if (before.length + bytes.length > MAX_FILE_SIZE) {
        return yield* problem("EFBIG", asked);
      }
      return yield* put(id, path, {
        kind: "file",
        mode: mode ?? entry?.mode ?? FILE_MODE,
        bytes: Bytes.concat([before, bytes]),
      });
    },
    (effect, id) => changing(id)(effect),
  );

  const makeFolderInFiles: WorkspaceFiles["Service"]["makeFolder"] = Effect.fn("WorkspaceFiles.makeFolder")(
    (id, path, options) => changing(id)(makeFolder(id, path, options)),
  );

  const remove: WorkspaceFiles["Service"]["remove"] = Effect.fn("WorkspaceFiles.remove")(
    function* (id, asked, { recursive, force }) {
      const { path, entry } = yield* resolve(id, asked, false);
      if (entry === undefined) {
        return force ? undefined : yield* problem("ENOENT", asked);
      }
      yield* writable(path, asked);
      const children = entry.kind === "directory" ? yield* childrenOf(id, path) : [];
      if (children.length > 0 && !recursive) {
        return yield* problem("ENOTEMPTY", asked);
      }
      // Those that are always there are only emptied.
      yield* ask(path === "/" ? files.removeAll(id) : files.remove(id, path));
      return undefined;
    },
    (effect, id) => changing(id)(effect),
    (effect, _id, _path, { force }) =>
      force ? Effect.catchReason(effect, "FileProblem", "ENOENT", () => Effect.void) : effect,
  );

  const move: WorkspaceFiles["Service"]["move"] = Effect.fn("WorkspaceFiles.move")(
    function* (id, from, to) {
      const source = yield* resolve(id, from, false);
      const destination = yield* resolve(id, to, false);
      if (source.entry === undefined) {
        return yield* problem("ENOENT", from);
      }
      yield* writable(source.path, from);
      yield* writable(destination.path, to);
      if (source.path === destination.path) {
        return undefined;
      }
      if (ROOTS.has(source.path) || ROOTS.has(destination.path) || PosixPath.isWithin(destination.path, source.path)) {
        return yield* problem("EINVAL", from);
      }
      const isFolder = source.entry.kind === "directory";
      if (destination.entry !== undefined) {
        if ((destination.entry.kind === "directory") !== isFolder) {
          return yield* problem(isFolder ? "ENOTDIR" : "EISDIR", to);
        }
        if (isFolder && (yield* childrenOf(id, destination.path)).length > 0) {
          return yield* problem("ENOTEMPTY", to);
        }
        yield* ask(files.remove(id, destination.path));
      }
      const moved = yield* ask(files.from(id, source.path));
      for (const row of moved) {
        const path = `${destination.path}${row.path.slice(source.path.length)}`;
        yield* writable(path, to);
        yield* ask(files.move(row.id, path));
      }
      return undefined;
    },
    (effect, id) => changing(id)(effect),
  );

  const copyAll: WorkspaceFiles["Service"]["copyAll"] = Effect.fn("WorkspaceFiles.copyAll")((from, to) =>
    Effect.gen(function* () {
      for (const { path, kind, mode, size, target, modifiedAt } of yield* ask(files.of(from))) {
        const id = yield* random.uuidV4();
        const content = kind === "file" ? yield* cipher.seal(to, id, yield* Effect.orDie(contentOf(from, path))) : null;
        yield* ask(files.put(to, { id, path, kind, mode, size, content, target }));
        yield* ask(files.change(to, path, { modifiedAt }));
      }
    }).pipe(changing(from)),
  );

  const link: WorkspaceFiles["Service"]["link"] = Effect.fn("WorkspaceFiles.link")(
    function* (id, target, asked) {
      const { path, entry } = yield* resolve(id, asked, false);
      yield* writable(path, asked);
      return entry === undefined
        ? yield* put(id, path, { kind: "symlink", mode: 0o777, target })
        : yield* problem("EEXIST", asked);
    },
    (effect, id) => changing(id)(effect),
  );

  const change: WorkspaceFiles["Service"]["change"] = Effect.fn("WorkspaceFiles.change")(
    function* (id, asked, to) {
      const { path } = yield* existing(id, asked, true);
      yield* writable(path, asked);
      yield* ask(files.change(id, path, to));
    },
    (effect, id) => changing(id)(effect),
  );

  return WorkspaceFiles.of({
    all: allInFiles,
    stat,
    list,
    open,
    read,
    write,
    makeFolder: makeFolderInFiles,
    remove,
    move,
    copyAll,
    link,
    change,
  });
});

export const WorkspaceFilesLive = Layer.effect(WorkspaceFiles, makeWorkspaceFiles()).pipe(
  Layer.provide(WorkspaceFileStoreLive),
);
