import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeWorkerRunner from "@effect/platform-node/NodeWorkerRunner";
import * as ErrorText from "@loft/utils/ErrorText";
import * as PosixPath from "@loft/utils/PosixPath";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as WorkerRunner from "effect/workers/WorkerRunner";
import { Bash, InMemoryFs } from "just-bash";
import type { CpOptions, FileContent, FsStat, IFileSystem, MkdirOptions, RmOptions } from "just-bash";

import type { WorkspaceEntry } from "../files/WorkspaceFiles.ts";
import type { AnswerTo, FileRequest, FromShell, ToShell } from "./protocol.ts";

// Runs one script and is thrown away with all the script may have done to it. Its files are the server's: each
// operation is a message there and back.

type Answered = Extract<ToShell, { readonly _tag: "Answer" }>["value"];

/** What programs know as an error of files: they look at its code and its message. */
class Refused extends Schema.TaggedError<Refused>()("Refused", {
  message: Schema.String,
  code: Schema.optionalKey(Schema.String),
}) {}

/** Asks the server to do something with its files. It refuses with an error that programs know. */
type Ask = <Request extends FileRequest>(request: Request) => Effect.Effect<AnswerTo<Request>, Refused>;

/** The folders of the system the script believes to be on: its programs and devices. They last as long as it. */
const SYSTEM = ["bin", "dev", "proc", "usr"];
const isSystem = (path: string) => SYSTEM.includes(path.split("/")[1] ?? "");

const encoder = new TextEncoder();
const bytesOf = (content: FileContent, encoding: BufferEncoding | null | undefined): Uint8Array =>
  typeof content !== "string"
    ? content
    : encoding === "binary" || encoding === "latin1"
      ? Uint8Array.from(content, (character) => character.charCodeAt(0))
      : encoding === "base64" || encoding === "hex"
        ? Buffer.from(content, encoding)
        : encoder.encode(content);
const encodingOf = (options: { readonly encoding?: BufferEncoding | null } | BufferEncoding | undefined) =>
  typeof options === "string" ? options : options?.encoding;

const statOf = ({ path, kind, mode, size, modifiedAt }: WorkspaceEntry): FsStat => ({
  isFile: kind === "file",
  isDirectory: kind === "directory",
  isSymbolicLink: kind === "symlink",
  mode,
  size,
  mtime: DateTime.toDate(DateTime.makeUnsafe(modifiedAt)),
  // The path without links: `mv` and `cp` will not write a file over itself.
  identity: path,
});

/** Does it with the system's folders if the path is of one, whose errors go to the script as they are. */
const either = <A>(path: string, own: () => Promise<A>, asked: Effect.Effect<A, Refused>): Effect.Effect<A, Refused> =>
  isSystem(path) ? Effect.promise(own) : asked;

/** The server's files, with the system's own folders beside them. */
const serverFiles = (system: InMemoryFs, ask: Ask) => {
  const entryAt = (path: string, follow: boolean) => ask({ _tag: "Stat", path, follow });

  const stat = (path: string) => either(path, () => system.stat(path), Effect.map(entryAt(path, true), statOf));
  const lstat = (path: string) => either(path, () => system.lstat(path), Effect.map(entryAt(path, false), statOf));
  const realpath = (path: string) =>
    either(
      path,
      () => system.realpath(path),
      Effect.map(entryAt(path, true), (entry) => entry.path),
    );
  const readlink = (path: string) =>
    either(
      path,
      () => system.readlink(path),
      Effect.flatMap(entryAt(path, false), ({ target }) =>
        target === null
          ? Effect.fail(new Refused({ message: `EINVAL: invalid argument, readlink '${path}'` }))
          : Effect.succeed(target),
      ),
    );

  const read = (path: string) => either(path, () => system.readFileBuffer(path), ask({ _tag: "Read", path }));
  const write = (
    path: string,
    content: FileContent,
    how: "replace" | "append",
    options?: Parameters<IFileSystem["writeFile"]>[2],
  ) =>
    either(
      path,
      () => (how === "append" ? system.appendFile(path, content, options) : system.writeFile(path, content, options)),
      Effect.suspend(() => ask({ _tag: "Write", path, bytes: bytesOf(content, encodingOf(options)), how })),
    );

  const mkdir = (path: string, { recursive = false }: MkdirOptions = {}) =>
    either(path, () => system.mkdir(path, { recursive }), ask({ _tag: "MakeFolder", path, parents: recursive }));
  const list = (path: string) =>
    either(
      path,
      () => system.readdirWithFileTypes(path),
      Effect.map(ask({ _tag: "List", path }), (entries) => {
        const all = entries.map(({ path: at, kind }) => ({
          name: PosixPath.name(at),
          isFile: kind === "file",
          isDirectory: kind === "directory",
          isSymbolicLink: kind === "symlink",
        }));
        if (PosixPath.normalize(path) === "/") {
          all.push(...SYSTEM.map((name) => ({ name, isFile: false, isDirectory: true, isSymbolicLink: false })));
        }
        return all.toSorted((one, other) => (one.name < other.name ? -1 : 1));
      }),
    );
  const rm = (path: string, { recursive = false, force = false }: RmOptions = {}) =>
    either(path, () => system.rm(path, { recursive, force }), ask({ _tag: "Remove", path, recursive, force }));
  const chmod = (path: string, mode: number) =>
    either(path, () => system.chmod(path, mode), ask({ _tag: "Change", path, mode }));
  const symlink = (target: string, path: string) =>
    either(path, () => system.symlink(target, path), ask({ _tag: "Link", target, path }));

  const cp = Effect.fnUntraced(function* (
    from: string,
    to: string,
    options: CpOptions = {},
  ): Effect.fn.Return<void, Refused> {
    const source = yield* lstat(from);
    if (source.isSymbolicLink) {
      return yield* symlink(yield* readlink(from), to);
    }
    if (!source.isDirectory) {
      yield* write(to, yield* read(from), "replace");
      return yield* chmod(to, source.mode);
    }
    if (options.recursive !== true) {
      return yield* new Refused({ message: `EISDIR: is a directory, cp '${from}'` });
    }
    if (`${PosixPath.normalize(to)}/`.startsWith(`${PosixPath.normalize(from)}/`)) {
      return yield* new Refused({ message: `EINVAL: cannot copy '${from}' to a subdirectory of itself, '${to}'` });
    }
    yield* mkdir(to, { recursive: true });
    for (const { name } of yield* list(from)) {
      yield* cp(`${from}/${name}`, `${to}/${name}`, options);
    }
    return undefined;
  });
  const mv = (from: string, to: string) =>
    isSystem(from) || isSystem(to)
      ? Effect.andThen(cp(from, to, { recursive: true }), rm(from, { recursive: true }))
      : ask({ _tag: "Move", from, to });

  return { stat, lstat, realpath, readlink, read, write, mkdir, list, rm, chmod, symlink, cp, mv };
};

/** The files as the interpreter wants them, which waits for promises. */
const forBash = (system: InMemoryFs, ask: Ask): IFileSystem => {
  const files = serverFiles(system, ask);
  return {
    stat: (path) => Effect.runPromise(files.stat(path)),
    lstat: (path) => Effect.runPromise(files.lstat(path)),
    exists: (path) => Effect.runPromise(Effect.map(Effect.exit(files.stat(path)), Exit.isSuccess)),
    realpath: (path) => Effect.runPromise(files.realpath(path)),
    readlink: (path) => Effect.runPromise(files.readlink(path)),
    readFileBuffer: (path) => Effect.runPromise(files.read(path)),
    readFile: (path, options) =>
      Effect.runPromise(
        Effect.map(files.read(path), (bytes) => Buffer.from(bytes).toString(encodingOf(options) ?? "utf8")),
      ),
    writeFile: (path, content, options) => Effect.runPromise(files.write(path, content, "replace", options)),
    appendFile: (path, content, options) => Effect.runPromise(files.write(path, content, "append", options)),
    createExclusive: (path, { mode, directory = false }) =>
      Effect.runPromise(
        directory
          ? ask({ _tag: "MakeFolder", path, parents: false, mode })
          : ask({ _tag: "Write", path, bytes: new Uint8Array(), how: "create", mode }),
      ),
    mkdir: (path, options) => Effect.runPromise(files.mkdir(path, options)),
    readdirWithFileTypes: (path) => Effect.runPromise(files.list(path)),
    readdir: (path) => Effect.runPromise(Effect.map(files.list(path), (all) => all.map(({ name }) => name))),
    rm: (path, options) => Effect.runPromise(files.rm(path, options)),
    cp: (from, to, options) => Effect.runPromise(files.cp(from, to, options)),
    mv: (from, to) => Effect.runPromise(files.mv(from, to)),
    chmod: (path, mode) => Effect.runPromise(files.chmod(path, mode)),
    utimes: (path, atime, mtime) =>
      Effect.runPromise(
        either(
          path,
          () => system.utimes(path, atime, mtime),
          ask({ _tag: "Change", path, modifiedAt: mtime.getTime() }),
        ),
      ),
    symlink: (target, path) => Effect.runPromise(files.symlink(target, path)),
    // Files have one name here, so a second one is a copy.
    link: (from, to) => Effect.runPromise(files.cp(from, to)),
    resolvePath: (base, path) => PosixPath.normalize(path, base),
    // Only a quicker way to match patterns, which are matched folder by folder without it.
    getAllPaths: () => [],
  };
};

/** Both streams, as a person would see them; what went wrong is last. */
const together = (stdout: string, stderr: string) =>
  stdout === "" || stderr === "" || stdout.endsWith("\n") ? stdout + stderr : `${stdout}\n${stderr}`;

const LIMITS = {
  maxCommandCount: 1_000_000,
  maxLoopIterations: 1_000_000,
  maxPythonTimeoutMs: 600_000,
  maxSqliteTimeoutMs: 600_000,
  maxOutputSize: 8 * 1024 * 1024,
};

const runScript = Effect.fnUntraced(function* (
  { command, cwd, home, env: given }: Extract<ToShell, { readonly _tag: "Run" }>,
  ask: Ask,
) {
  const system = new InMemoryFs();
  // It fills an empty file system with programs and devices, but only one of its own.
  const filled = new Bash({ fs: system, python: true });
  const env = { HOME: home, USER: "agent", LANG: "C.UTF-8", TMPDIR: "/tmp", ...given };
  const bash = new Bash({ fs: forBash(system, ask), python: true, cwd, env, executionLimits: LIMITS });
  void filled;
  return yield* Effect.tryPromise({
    try: () => bash.exec(command, { rawScript: true }),
    // Such as a redirection to where nothing can be written, which ends the script.
    catch: (error) => ErrorText.of(error),
  }).pipe(
    Effect.match({
      onFailure: (problem): FromShell => ({ _tag: "Ended", output: `bash: ${problem}`, exitCode: 1 }),
      onSuccess: ({ stdout, stderr, exitCode }): FromShell => ({
        _tag: "Ended",
        output: together(stdout, stderr),
        exitCode,
      }),
    }),
  );
});

/** What the server refused, as programs know it. */
const refusalOf = ({ message, code }: Extract<ToShell, { readonly _tag: "Refuse" }>) => new Refused({ message, code });

const worker = Effect.gen(function* () {
  const platform = yield* WorkerRunner.WorkerRunnerPlatform;
  const runner = yield* platform.start<typeof FromShell.Encoded, ToShell>();
  const waiting = new Map<number, Deferred.Deferred<Answered, Refused>>();
  let asked = 0;
  const ask: Ask = <Request extends FileRequest>(request: Request) =>
    Effect.suspend(() => {
      asked += 1;
      const answer = Deferred.makeUnsafe<Answered, Refused>();
      waiting.set(asked, answer);
      runner.sendUnsafe(0, { _tag: "Ask", id: asked, request });
      // SAFETY: the server answers each request with what `AnswerTo` says, which it is checked by too.
      return Deferred.await(answer) as Effect.Effect<AnswerTo<Request>, Refused>;
    });
  yield* runner.run((_port, message) => {
    if (message._tag === "Run") {
      return Effect.flatMap(runScript(message, ask), (ended) => runner.send(0, ended));
    }
    const answer = waiting.get(message.id);
    waiting.delete(message.id);
    if (answer === undefined) {
      return Effect.void;
    }
    return message._tag === "Answer"
      ? Deferred.succeed(answer, message.value)
      : Deferred.fail(answer, refusalOf(message));
  });
});

NodeRuntime.runMain(Effect.provide(worker, NodeWorkerRunner.layer));
