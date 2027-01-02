import type { CallId } from "@loft/domain/CallId";
import { BASH, NoShell, shellTitle } from "@loft/domain/CommandShell";
import type { CommandShell } from "@loft/domain/CommandShell";
import * as Tool from "@loft/engine/Tool";
import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import type * as Thread from "@loft/domain/Thread";
import type { FileProblem } from "@loft/domain/WorkspaceFile";
import { HOME, MAX_FILE_SIZE, WORKSPACE } from "@loft/domain/WorkspaceFile";
import * as TerminalText from "@loft/utils/TerminalText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { hiddenIn } from "../credentials/given.ts";
import { maskText } from "../secrets/mask.ts";
import * as PosixPath from "@loft/utils/PosixPath";
import * as ByteSource from "@loft/utils/ByteSource";
import { ComputerLinks } from "../environments/ComputerLinks.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { EnvironmentShells } from "../environments/EnvironmentShells.ts";
import { openKept } from "../environments/keptFiles.ts";
import { LocalSandbox, withoutLocalSandboxNote } from "../environments/LocalSandbox.ts";
import { mayBeUsed } from "../environments/mayBeUsed.ts";
import { Machines } from "../machines/Machines.ts";
import type { FileFailed } from "../environments/EnvironmentFiles.ts";
import { meantFrom } from "../environments/paths.ts";
import { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { Folders } from "../folders/Folders.ts";
import { Shell } from "../shell/Shell.ts";
import { Terminals } from "../terminals/Terminals.ts";
import { Threads } from "../threads/Threads.ts";
import { environmentMeant } from "../projects/environmentMeant.ts";
import { isWholeComputer } from "../environments/isWholeComputer.ts";
import { Projects } from "../projects/Projects.ts";
import { MAX_COPIED, Places } from "./Places.ts";
import type { Place } from "./Places.ts";
import { makeWorkspaceCommands } from "./workspaceCommands.ts";
import { InSandbox, leavingNothing, sandboxIn, withoutSandbox } from "./sandbox.ts";
import { workspacePath } from "../files/workspacePath.ts";

const DEFAULT_SECONDS = 120;
const MOST_SECONDS = 600;
/** Of a program that only shows something. The rest of what it prints is not read. */
const LOOKING = { timeout: Duration.seconds(60), maxSize: 50_000, env: { LANGUAGE: "en" } };

const NOTHING_TO_LOOK_IN =
  "`look` goes through the folder of the project, and there is none. `read` shows a file by its full path.";

const ranIn = ({ name }: CommandShell) =>
  `(There is no Bash, so this ran in ${shellTitle(name)}. Write commands for \`${name}\` there.)`;

const joinNotes = (...notes: ReadonlyArray<string | undefined>): string | undefined => {
  const present = notes.filter((one): one is string => one !== undefined && one !== "");
  return present.length === 0 ? undefined : present.join("\n");
};

const failing = (file: ByteSource.ByteSource<FileProblem | FileFailed>): ByteSource.ByteSource<Tool.ToolFailure> => ({
  size: file.size,
  read: (offset, length) =>
    Stream.catchTag(file.read(offset, length), ["FileProblem", "FileFailed"], (error) =>
      Stream.fail(Tool.toFailure(error)),
    ),
});

export const makePlaces = Effect.fn("makePlaces")(function* () {
  const commands = yield* makeWorkspaceCommands();
  const there = yield* EnvironmentFiles;
  const programs = yield* EnvironmentPrograms;
  const shells = yield* EnvironmentShells;
  const { check, traceless } = yield* ComputerLinks;
  const localSandbox = yield* LocalSandbox;
  const warnedSandbox = new Set<string>();
  const files = yield* WorkspaceFiles;
  const machines = yield* Machines;
  const shell = yield* Shell;
  const terminals = yield* Terminals;
  const threads = yield* Threads;
  const projects = yield* Projects;
  const folders = yield* Folders;

  /** The agent need not wait for one that sleeps. */
  const woken = (environment: Environment) =>
    Effect.flatMap(Tool.CallWaits, (waits) => waits(machines.use(environment)));
  /** What an agent does in an environment wakes it, if it is one that sleeps. */
  const awake = <A>(
    environment: Environment,
    work: Effect.Effect<A, EnvironmentUnavailable | FileFailed | NoShell | Tool.ToolFailure>,
  ) =>
    woken(environment).pipe(
      Effect.andThen(work),
      Effect.scoped,
      Effect.catchTag(["EnvironmentUnavailable", "FileFailed", "NoShell", "ToolFailure"], Tool.toFailure),
    );

  /** Nothing where Bash runs a command that names no shell, or if nobody can tell any more. */
  const inPlaceOfBash = (environment: Environment) =>
    shells.inPlaceOfBash(environment).pipe(Effect.catchTag("EnvironmentUnavailable", () => Effect.undefined));

  const inEnvironment = Effect.fnUntraced(function* (
    { id: threadId, projectId }: Pick<Thread.Thread, "id" | "projectId">,
    environment: Environment,
  ) {
    const from = yield* folders.beginOf({ id: threadId, projectId }, environment);
    /** A path as the agent means it, who is in the folder where commands begin. */
    const meant = (path: string) => (from === undefined ? path : meantFrom(from.path, path));
    const isFolder = (path: string) =>
      Effect.map(awake(environment, there.entry(environment, path)), (found) => found?.kind === "directory");
    /** That folder, which has to be there: with another one in its place, a path would not mean the same to all tools. */
    const start = Effect.gen(function* () {
      return from === undefined || (yield* isFolder(from.path))
        ? from?.path
        : yield* Tool.failed(
            from.isOfProject
              ? `The main folder of this project there, ${from.path}, does not exist any more. Say \`cwd\`, or name another one with \`folder\`.`
              : `The folder where commands begin there, ${from.path}, does not exist. Say \`cwd\`, such as \`~\`.`,
          );
    });
    const begun = (callId: CallId) => terminals.hasRun(threadId, callId);

    const projectFolders = Effect.map(folders.list(projectId), (all) =>
      all.filter(({ environmentId }) => environmentId === environment.id).map(({ path }) => path),
    );
    const prepare = Effect.fnUntraced(function* (cwd: string | undefined, alreadyBegun = false) {
      if (alreadyBegun) {
        return {};
      }
      if (yield* InSandbox) {
        const readOnlyFolders = [
          ...(from === undefined || environment.target._tag === "Local" ? [] : [from.path]),
          ...(yield* projectFolders),
        ];
        return {
          within: yield* awake(
            environment,
            sandboxIn({ print: programs.print, traceless, local: localSandbox }, environment, readOnlyFolders, cwd),
          ),
        };
      }
      if (environment.target._tag !== "Local" || !localSandbox.isLocalMode) {
        return {};
      }
      // Grant writes only to current project folders, never a cached former main folder or default folder.
      const outcome = yield* awake(
        environment,
        localSandbox.command(environment, { readOnly: false, folders: yield* projectFolders, cwd }),
      );
      if (outcome._tag === "Ready") {
        return { within: outcome.argv };
      }
      if (!warnedSandbox.has(outcome.reason)) {
        warnedSandbox.add(outcome.reason);
        yield* Effect.logWarning("Local-mode OS sandbox is unavailable", {
          environment: environment.name,
          reason: outcome.reason,
        });
      }
      return { reason: outcome.reason };
    });

    const requireIsolation = Effect.fnUntraced(function* (
      { within, reason }: { readonly within?: ReadonlyArray<string>; readonly reason?: string },
      changesEnv: boolean,
    ) {
      if (reason !== undefined) {
        return yield* Tool.failed(`Cannot isolate the command: ${reason}`);
      }
      if (within !== undefined && changesEnv) {
        return yield* Tool.failed(
          "An isolated command cannot override the launcher's environment. Set variables inside the program instead.",
        );
      }
      return within ?? [];
    });

    const folder = (cwd: string | undefined) => (cwd === undefined ? (from?.path ?? "~") : meant(cwd));
    const place: Place = {
      name: environment.name,
      programs: {
        wake: woken(environment),
        environment,
        folder,
        prepare: Effect.fnUntraced(function* (cwd, changesEnv) {
          return yield* requireIsolation(yield* prepare(cwd === undefined ? yield* start : meant(cwd)), changesEnv);
        }),
      },
      isWholeComputer: isWholeComputer(environment),
      canBeUsed: mayBeUsed(environment).pipe(
        Effect.andThen(
          environment.target._tag === "Computer" ? check(environment) : machines.mayBeReached(environment),
        ),
        Effect.catchTag("EnvironmentUnavailable", Tool.toFailure),
      ),
      look: Effect.fnUntraced(function* (argv) {
        // It does not say to choose another one, as `start` does: an agent that may only read cannot.
        return from !== undefined && (yield* isFolder(from.path))
          ? yield* awake(environment, programs.print(environment, argv, { ...LOOKING, cwd: from.path }))
          : yield* Tool.failed(NOTHING_TO_LOOK_IN);
      }),
      open: awake(environment, there.open(environment, from?.path)),
      openFile: (path, maxSize) =>
        woken(environment).pipe(
          Effect.andThen(there.openFile(environment, meant(path), maxSize)),
          Effect.catchTag(["EnvironmentUnavailable", "FileFailed"], Tool.toFailure),
          Effect.map((file) => ({
            ...failing(file),
            at: { environment, path: file.path, modifiedAt: file.modifiedAt },
          })),
        ),
      writeFile: (path, file, beforeWrite) =>
        awake(environment, Effect.andThen(beforeWrite, there.writeFile(environment, meant(path), file))),
      filesAt: (path, most = MAX_COPIED) => awake(environment, there.filesAt(environment, meant(path), most)),
      makeExecutable: (paths) => awake(environment, there.makeExecutable(environment, paths.map(meant))),
      copies: yield* machines.copies(environment),
      gives: yield* machines.gives(environment),
      begun,
      run: Effect.fnUntraced(function* (command, { callId, output, resumes }) {
        const thread = yield* Effect.orDie(threads.meta(threadId));
        const alreadyBegun = yield* begun(callId);
        // One that goes on is where it was, whatever became of the folder since.
        const cwd = command.cwd !== undefined ? meant(command.cwd) : alreadyBegun ? undefined : yield* start;
        const { shell: named } = command;
        const shellPath =
          named === undefined || alreadyBegun
            ? undefined
            : (yield* awake(environment, shells.named(environment, named))).path;
        const run = (within?: ReadonlyArray<string>) =>
          terminals.run({ ...command, cwd, shell: shellPath, thread, callId, environment, output, resumes, within });
        const ready = yield* prepare(cwd, alreadyBegun);
        if (command.operation !== undefined) {
          yield* requireIsolation(ready, Object.keys(command.given.env).length > 0);
        }
        const { within, reason } = ready;
        if (yield* InSandbox) {
          return yield* leavingNothing(run(within));
        }
        const end = yield* run(within);
        const other = named === undefined ? yield* inPlaceOfBash(environment) : undefined;
        const joined = joinNotes(
          end.note,
          other === undefined ? undefined : ranIn(other),
          reason === undefined ? undefined : withoutLocalSandboxNote(reason),
        );
        return joined === undefined ? end : { ...end, note: joined };
      }),
    };
    return place;
  });

  const kept = ({ id: threadId, projectId }: Pick<Thread.Thread, "id" | "projectId">): Place => {
    const write = Effect.fnUntraced(function* (path: string, bytes: Uint8Array) {
      yield* files.makeFolder(projectId, PosixPath.parent(path), { parents: true });
      yield* files.write(projectId, path, bytes);
    });
    return {
      name: WORKSPACE,
      isWholeComputer: false,
      canBeUsed: Effect.void,
      // It has no Git.
      look: () => Effect.fail(Tool.failed("`workspace` has no Git: look around there with `bash`")),
      open: Effect.succeed(
        openKept({
          id: `workspace:${projectId}`,
          home: HOME,
          normalize: PosixPath.normalize,
          stat: (path) => files.stat(projectId, path),
          open: (path) => files.open(projectId, path),
          read: (path) => files.read(projectId, path),
          write,
        }),
      ),
      openFile: (path) =>
        Effect.map(Effect.catchTag(files.open(projectId, workspacePath(path)), "FileProblem", Tool.toFailure), failing),
      writeFile: (path, file, beforeWrite) =>
        file.size > MAX_FILE_SIZE
          ? Effect.fail(Tool.failed(`The workspace takes files of up to ${MAX_FILE_SIZE / 1024 / 1024} MB`))
          : Effect.flatMap(Stream.mkUint8Array(ByteSource.content(file)), (bytes) =>
              Effect.andThen(
                beforeWrite,
                Effect.catchTag(write(workspacePath(path), bytes), "FileProblem", Tool.toFailure),
              ),
            ),
      filesAt: Effect.fnUntraced(function* (path, most = MAX_COPIED) {
        const top = yield* Effect.catchTag(files.stat(projectId, workspacePath(path)), "FileProblem", Tool.toFailure);
        const isFolder = top.kind === "directory";
        const entries = isFolder
          ? (yield* files.all(projectId)).filter(
              (entry) => entry.path !== top.path && PosixPath.isWithin(entry.path, top.path),
            )
          : [top];
        const found = entries.filter(({ kind }) => kind === "file");
        return found.length > most
          ? yield* Tool.failed(`${path} has more than ${most} files`)
          : {
              isFolder,
              links: entries.filter(({ kind }) => kind === "symlink").length,
              files: found.map((entry) => ({
                path: entry.path.slice(top.path === "/" ? 1 : top.path.length + 1),
                size: entry.size,
                isExecutable: (entry.mode & 0o100) !== 0,
              })),
            };
      }),
      makeExecutable: (paths) =>
        Effect.forEach(paths, (path) => files.change(projectId, workspacePath(path), { mode: 0o755 }), {
          discard: true,
        }).pipe(Effect.catchTag("FileProblem", Tool.toFailure)),
      copies: "always",
      gives: ["environment"],
      begun: (callId) => commands.hasBegun(threadId, callId),
      run: Effect.fnUntraced(function* (
        { command, cwd, shell: other = BASH, timeoutSeconds = DEFAULT_SECONDS, given },
        { callId, output },
      ) {
        if (yield* InSandbox) {
          return yield* withoutSandbox(WORKSPACE, "it keeps what commands write");
        }
        if (other !== BASH) {
          return yield* Tool.failed(new NoShell({ environment: WORKSPACE, shell: other, others: [BASH] }).message);
        }
        // Before it is written down as begun, or a server that stops just then would leave it so.
        yield* yield* Tool.CallNeedsEnd;
        const isFirst = yield* commands.begin(threadId, callId);
        // No terminal holds it, so it ended with the server, and nobody knows how far it got.
        if (!isFirst) {
          return yield* Tool.failed(
            "The server stopped while this ran. Some of it may be done: look at the files before you run it again.",
          );
        }
        const folder = cwd === undefined ? HOME : workspacePath(cwd);
        const { kind } = yield* Effect.catchTag(files.stat(projectId, folder), "FileProblem", Tool.toFailure);
        if (kind !== "directory") {
          return yield* Tool.failed(`${folder} is not a folder`);
        }
        const timeout = Duration.seconds(Math.min(MOST_SECONDS, Math.max(1, timeoutSeconds)));
        const hidden = hiddenIn(given);
        const ended = yield* Effect.catchTag(
          shell.run({ projectId, command, cwd: folder, timeout, env: given.env }),
          "ShellFailed",
          ({ message }) => Tool.failed(maskText(hidden, message)),
        );
        const plain = TerminalText.make(undefined, "pipe");
        const printed = plain.push(new TextEncoder().encode(maskText(hidden, ended.output))) + plain.end();
        output(printed, undefined, plain.colors);
        return { output: printed, exitCode: ended.exitCode, ...plain.colors() };
      }),
    };
  };

  const named: Places["Service"]["named"] = Effect.fnUntraced(function* (threadId, at, isEnvironment = false) {
    const thread = yield* Effect.orDie(threads.meta(threadId));
    const equipped = yield* Effect.orDie(projects.equipped(thread.projectId, threadId));
    const { environments: attached } = equipped;
    if (!isEnvironment && (at === WORKSPACE || (at === undefined && attached.length === 0))) {
      return kept(thread);
    }
    const found = environmentMeant(equipped, at);
    if (found === undefined) {
      if (attached.length === 0 && isEnvironment) {
        return yield* Tool.failed("No environment is attached.");
      }
      const names = [...attached.map(({ name }) => name), ...(isEnvironment ? [] : [WORKSPACE])].join(", ");
      return yield* Tool.failed(
        at === undefined
          ? `Say where with \`at\`. There are: ${names}`
          : (yield* machines.isDeleted(thread.projectId, at))
            ? `"${at}" was deleted, with all that was in it. There are: ${names}`
            : `"${at}" is not attached. There are: ${names}. If it is among those that you can bring in, \`equip\` it.`,
      );
    }
    return yield* inEnvironment(thread, found);
  });
  return Places.of({ named });
});

export const PlacesLive = Layer.effect(Places, makePlaces());
