import { FileMovedOn, LONGEST_EDITED, markOfText } from "@loft/domain/FilePlace";
import type { Folder, EditedText } from "@loft/domain/FilePlace";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Stats } from "ssh2";

import { HostProblem } from "../Host.ts";
import type { HostId } from "../Host.ts";
import type { HostFile } from "../HostFile.ts";
import { Connections } from "./Connections.ts";
import { HostFiles } from "./HostFiles.ts";
import { sftpOf, SftpRefusal } from "./NodeSftp.ts";
import type { Sftp } from "./NodeSftp.ts";
import { openSftp } from "./NodeSsh.ts";

/** Of a folder with more, the first by their names. */
const MOST = 5000;
/** Links whose ends are looked at together. */
const AT_ONCE = 16;

const refused = (user: string, path: string) => (refusal: SftpRefusal) =>
  new HostProblem({
    detail:
      refusal.reason._tag === "Missing"
        ? `There is no ${path}`
        : refusal.reason._tag === "Forbidden"
          ? `${user} may not do that with ${path}`
          : `${path}: ${refusal.message}`,
  });
const isRefusal = Schema.is(SftpRefusal);
const entryOf = (name: string, stats: Stats): Folder["entries"][number] => ({
  name,
  kind: stats.isDirectory() ? "directory" : "file",
  size: stats.size,
  modifiedAt: stats.mtime * 1000,
  isIgnored: false,
});

/** Nothing where there is none. */
const statOf = (sftp: Sftp, path: string) =>
  Effect.catchReason(sftp.stat(path), "SftpRefusal", "Missing", () => Effect.undefined);

const readText = (bytes: Uint8Array): string | undefined => {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
};

export const replaceExisting = Effect.fnUntraced(function* (
  sftp: Pick<Sftp, "setMode" | "renameOver">,
  from: string,
  to: string,
  mode: number,
) {
  yield* sftp.setMode(from, mode & 0o7777);
  return yield* sftp.renameOver(from, to);
});

export const makeHostFiles = Effect.fn("makeHostFiles")(function* () {
  const connections = yield* Connections;

  /** What a host was asked last over SFTP, by its connection: a channel is made once for each. */
  const channels = new WeakMap<object, Sftp>();
  const sftpTo = Effect.fnUntraced(function* (id: HostId) {
    const { client, name, user } = yield* connections.to(id);
    const known = channels.get(client);
    if (known !== undefined) {
      return { sftp: known, user };
    }
    const sftp = sftpOf(yield* openSftp(client, name));
    channels.set(client, sftp);
    return { sftp, user };
  });
  /** Asks for something about a path, and says what is wrong with that in words for a person. */
  const about = <A, E>(id: HostId, path: string, ask: (sftp: Sftp) => Effect.Effect<A, SftpRefusal | E>) =>
    Effect.flatMap(sftpTo(id), ({ sftp, user }) =>
      // BOUNDARY: The caller’s stream can fail with any E, even another error tagged SftpRefusal.
      Effect.catchIf(ask(sftp), isRefusal, (refusal) => Effect.fail(refused(user, path)(refusal))),
    ).pipe(Effect.scoped);

  const readNow = Effect.fnUntraced(function* (sftp: Sftp, path: string) {
    const stats = yield* statOf(sftp, path);
    if (stats === undefined) {
      return { _tag: "Gone" } satisfies HostFile;
    }
    const known = { size: stats.size, modifiedAt: stats.mtime * 1000 };
    if (stats.isDirectory()) {
      return { _tag: "Other", ...known, why: "folder" } satisfies HostFile;
    }
    if (stats.size > LONGEST_EDITED) {
      return { _tag: "Other", ...known, why: "large" } satisfies HostFile;
    }
    // Those below /proc say that there is nothing in them, which is what is shown then.
    const text = readText(yield* Stream.mkUint8Array(sftp.read(path, 0, stats.size)));
    return text === undefined
      ? ({ _tag: "Other", ...known, why: "noText" } satisfies HostFile)
      : ({ _tag: "Text", ...known, text } satisfies HostFile);
  });

  const removeAll = (sftp: Sftp, path: string): Effect.Effect<void, SftpRefusal> =>
    Effect.gen(function* () {
      const stats = yield* sftp.lstat(path);
      if (!stats.isDirectory()) {
        return yield* sftp.removeFile(path);
      }
      yield* Effect.forEach(
        yield* sftp.entries(path),
        ({ filename }) => Effect.suspend(() => removeAll(sftp, `${path}/${filename}`)),
        { discard: true },
      );
      return yield* sftp.removeFolder(path);
    });

  const home = Effect.fn("HostFiles.home")((id: HostId) => about(id, "~", (sftp) => sftp.realPath(".")));

  const folder = Effect.fn("HostFiles.folder")((id: HostId, path: string) =>
    about(id, path, (sftp) =>
      Effect.gen(function* () {
        const all = (yield* sftp.entries(path))
          .filter(({ filename }) => filename !== "." && filename !== "..")
          .toSorted((one, other) => (one.filename < other.filename ? -1 : 1));
        const entries = yield* Effect.forEach(
          all.slice(0, MOST),
          ({ filename, attrs }) =>
            attrs.isSymbolicLink()
              ? Effect.map(
                  // One that leads nowhere is shown as what it is.
                  Effect.orElseSucceed(sftp.stat(`${path === "/" ? "" : path}/${filename}`), () => attrs),
                  (stats) => entryOf(filename, stats),
                )
              : Effect.succeed(entryOf(filename, attrs)),
          { concurrency: AT_ONCE },
        );
        return {
          entries,
          isCut: all.length > MOST,
        } satisfies Folder;
      }),
    ),
  );

  const read = Effect.fn("HostFiles.read")((id: HostId, path: string) =>
    about(id, path, (sftp) => readNow(sftp, path)),
  );

  const open: HostFiles["Service"]["open"] = Effect.fn("HostFiles.open")(function* (id, path) {
    const { sftp, user } = yield* sftpTo(id);
    const say = refused(user, path);
    const stats = yield* Effect.catchTag(sftp.stat(path), "SftpRefusal", (error) => Effect.fail(say(error)));
    if (stats.isDirectory()) {
      return yield* new HostProblem({ detail: `${path} is a folder` });
    }
    return {
      source: {
        size: stats.size,
        read: (from, length) =>
          Stream.catchTag(sftp.read(path, from, length), "SftpRefusal", (error) => Stream.fail(say(error))),
      },
      modifiedAt: stats.mtime * 1000,
    };
  });

  const save = Effect.fn("HostFiles.save")((id: HostId, path: string, { before, text }: EditedText) =>
    about(id, path, (sftp) =>
      Effect.gen(function* () {
        const now = yield* readNow(sftp, path);
        const mark = now._tag === "Text" ? markOfText(now.text) : null;
        if (mark !== before || now._tag === "Other") {
          return yield* new FileMovedOn();
        }
        return yield* sftp.write(path, "w", 0, Stream.make(new TextEncoder().encode(text)), () => undefined);
      }),
    ),
  );

  const makeFolder = Effect.fn("HostFiles.makeFolder")((id: HostId, path: string) =>
    about(id, path, (sftp) =>
      Effect.gen(function* () {
        if ((yield* statOf(sftp, path)) !== undefined) {
          return yield* new HostProblem({ detail: `There is a ${PosixPath.name(path)} already` });
        }
        return yield* sftp.makeFolder(path);
      }),
    ),
  );

  const rename = Effect.fn("HostFiles.rename")((id: HostId, from: string, to: string) =>
    about(id, from, (sftp) =>
      Effect.gen(function* () {
        if ((yield* statOf(sftp, to)) !== undefined) {
          return yield* new HostProblem({ detail: `There is a ${PosixPath.name(to)} already` });
        }
        return yield* sftp.rename(from, to);
      }),
    ),
  );

  const remove = Effect.fn("HostFiles.remove")((id: HostId, path: string) =>
    path === "/"
      ? Effect.fail(new HostProblem({ detail: "All of the host is not deleted" }))
      : about(id, path, (sftp) =>
          Effect.catchReason(removeAll(sftp, path), "SftpRefusal", "Missing", () => Effect.void),
        ),
  );

  const isThere = Effect.fn("HostFiles.isThere")((id: HostId, path: string) =>
    about(id, path, (sftp) => Effect.map(statOf(sftp, path), (stats) => stats !== undefined)),
  );

  const write: HostFiles["Service"]["write"] = Effect.fn("HostFiles.write")((id, path, from, bytes, onWritten) =>
    // What was there of it before is cut off by `w`, and kept by `r+`.
    about(id, path, (sftp) => sftp.write(path, from === 0 ? "w" : "r+", from, bytes, onWritten)),
  );

  const replace = Effect.fn("HostFiles.replace")((id: HostId, from: string, to: string) =>
    about(id, to, (sftp) =>
      Effect.gen(function* () {
        const before = yield* statOf(sftp, to);
        if (before === undefined) {
          return yield* sftp.rename(from, to);
        }
        return yield* replaceExisting(sftp, from, to, before.mode);
      }),
    ),
  );

  return HostFiles.of({ home, folder, read, open, save, makeFolder, rename, remove, isThere, write, replace });
});

export const HostFilesLive = Layer.effect(HostFiles, makeHostFiles());
