import type { CallId } from "@loft/domain/CallId";
import type { ToolCall, ToolFailure } from "@loft/engine/Tool";
import type { NoShell } from "@loft/domain/CommandShell";
import type * as Environment from "@loft/domain/Environment";
import type { NotFound } from "@loft/domain/error";
import type * as Terminal from "@loft/domain/Terminal";
import type * as Thread from "@loft/domain/Thread";
import type * as Project from "@loft/domain/Project";
import type { FolderProblem, ProjectFolder } from "@loft/domain/ProjectFolder";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

import type { Given } from "../credentials/given.ts";
import type { CommandEnd } from "../scripts/commandAnswer.ts";
import type { Size } from "./terminalScreen.ts";

import type { ThreadMeta } from "../history/ThreadStore.ts";

export type TerminalEvent =
  | { readonly _tag: "Output"; readonly bytes: Uint8Array }
  /** All that it printed before is told. Once, and before it says that it ended. */
  | { readonly _tag: "CaughtUp" }
  | Terminal.TerminalEnded;

export interface RunCommand {
  readonly operation?: string;
  readonly thread: ThreadMeta;
  readonly callId: CallId;
  readonly environment: Environment.Environment;
  /** The home folder without it. */
  readonly cwd?: string | undefined;
  readonly command: string;
  /** The path of the shell that runs it. Without one it is Bash, or what the environment has in its place. */
  readonly shell?: string | undefined;
  /** The program with its arguments that runs a shell with the command, where that is not to run as it is. */
  readonly within?: ReadonlyArray<string> | undefined;
  readonly timeoutSeconds?: number | undefined;
  /** Whether it reads what is typed. */
  readonly isInteractive: boolean;
  readonly isStand?: boolean;
  /** What a new command gets of credentials. One that goes on has what it was given then. */
  readonly given: Given;
  /** Gets the readable output as it comes. */
  readonly output: ToolCall["output"];
  /** Whether an interrupted call will run again: its command is left running then, and killed otherwise. */
  readonly resumes: () => boolean;
}

export interface LogOptions extends Pick<RunCommand, "callId" | "environment"> {
  readonly thread: Pick<Thread.Thread, "id" | "projectId">;
  readonly title: string;
  /** What it must not show. */
  readonly hidden: ReadonlyArray<Redacted.Redacted>;
}
export interface TerminalLog {
  readonly take: (bytes: Uint8Array) => void;
  /** A line of Loft's own. */
  readonly say: (text: string) => void;
  /** With what the program ended that it is about. */
  readonly ended: (exitCode: number) => void;
}

export interface OpenOptions {
  readonly folder?: ProjectFolder | undefined;
  /** Another one than what the environment has for people. */
  readonly shell?: string | undefined;
  readonly newId?: string | undefined;
}

/** A program that a person works with by themselves, in no project. */
export interface OwnProgram {
  /** Of the caller's choice, and of no terminal that is there. */
  readonly id: Terminal.TerminalId;
  readonly title: string;
  /** For `bash`. */
  readonly command: string;
  /** Without it, Loft's own server. */
  readonly environment?: Environment.Environment;
}

/** Terminals on environments. Programs in them outlive the server, which finds them again when it starts. */
export class Terminals extends Context.Service<
  Terminals,
  {
    readonly get: (id: Terminal.TerminalId) => Effect.Effect<Terminal.Terminal, NotFound>;
    /** What it printed, as an agent may read it. */
    readonly text: (id: Terminal.TerminalId) => Effect.Effect<string>;
    /** Ends all of a project, also those on environments that do not answer now. */
    readonly closeAll: (projectId: Project.ProjectId) => Effect.Effect<void>;
    /** Those the thread's agent runs commands in. */
    readonly commands: (thread: Pick<Thread.Thread, "id">) => Effect.Effect<ReadonlyArray<Terminal.Terminal>>;
    /** All that runs in an environment. */
    readonly runningIn: (id: Environment.EnvironmentId) => Effect.Effect<ReadonlyArray<Terminal.RunningProgram>>;
    /** Those people opened. */
    readonly shells: (projectId: Project.ProjectId) => Effect.Effect<ReadonlyArray<Terminal.Terminal>>;
    /** Opens a shell for a person, where commands of the project begin or in another one of its folders. */
    readonly open: (
      projectId: Project.ProjectId,
      environment: Environment.Environment,
      options?: OpenOptions,
    ) => Effect.Effect<Terminal.Terminal, Environment.EnvironmentUnavailable | FolderProblem | NoShell>;
    /** Opens or resumes a shell in an environment with no project, waking it if asleep. */
    readonly openAlone: (
      environment: Environment.Environment,
    ) => Effect.Effect<Terminal.TerminalId, Environment.EnvironmentUnavailable | NoShell>;
    /** Ends the shell opened alone in an environment, and forgets what was printed there. */
    readonly closeAlone: (
      environmentId: Environment.EnvironmentId,
    ) => Effect.Effect<void, Environment.EnvironmentUnavailable>;
    /** No agent and no project has it, and only who opened it closes it. */
    readonly openOwn: (program: OwnProgram) => Effect.Effect<void, Environment.EnvironmentUnavailable>;
    /** How that does; nothing for one that is not there. */
    readonly own: (id: Terminal.TerminalId) => Effect.Effect<Pick<Terminal.Terminal, "state" | "exitCode"> | undefined>;
    readonly closeOwn: (id: Terminal.TerminalId) => Effect.Effect<void>;
    /** Runs an agent's command in a terminal of its own; again for the same call, it goes on with that one. */
    /** Whether a call of an agent has one already, as it comes again after a restart. */
    readonly hasRun: (id: Thread.ThreadId, callId: CallId) => Effect.Effect<boolean>;
    readonly run: (options: RunCommand) => Effect.Effect<CommandEnd, ToolFailure>;
    /**
     * One that only shows what it is handed, until the scope closes. For the same call it is the same one, which goes on
     * where that ended.
     */
    readonly log: (options: LogOptions) => Effect.Effect<TerminalLog, never, Scope.Scope>;
    /** Answers whether it was handed on: a terminal may have ended, or be out of reach. */
    readonly write: (id: Terminal.TerminalId, input: Terminal.TerminalInput) => Effect.Effect<boolean>;
    /** The same by an agent, which looks after its command itself from then on: nobody else is waited for. */
    readonly type: (id: Terminal.TerminalId, data: string) => Effect.Effect<boolean>;
    /** Its first one where it does not run, or not yet, and where its environment does not answer. */
    readonly size: (id: Terminal.TerminalId) => Effect.Effect<Size>;
    /** Whether it does not show what is typed, as where a password is asked for. Waits while it is being reached. */
    readonly hidesInput: (id: Terminal.TerminalId) => Effect.Effect<boolean, Environment.EnvironmentUnavailable>;
    /** Whether something runs in a shell beside itself. Also where its system does not tell. */
    readonly isAtWork: (id: Terminal.TerminalId) => Effect.Effect<boolean, Environment.EnvironmentUnavailable>;
    readonly close: (id: Terminal.TerminalId) => Effect.Effect<void, NotFound | Environment.EnvironmentUnavailable>;
    /** All it printed that is kept, then what it prints, until it ends. */
    readonly watch: (id: Terminal.TerminalId) => Stream.Stream<TerminalEvent, NotFound>;
  }
>()("@loft/server/terminals/Terminals") {}
