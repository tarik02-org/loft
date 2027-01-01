import type * as Environment from "@loft/domain/Environment";
import type { TerminalId } from "@loft/domain/Terminal";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

/** The environment does not have the terminal any more. */
export class TerminalGone extends Schema.TaggedError<TerminalGone>()("TerminalGone", {}) {}

/** How a program in a terminal ended. */
export interface TerminalEnd {
  readonly exitCode: number;
  /** Whether all that it printed has come. Only a command can tell, and none on Windows. */
  readonly output: "whole" | "cut" | "unknown";
}

/** An attachment to a terminal in an environment. Closing its scope lets go of the terminal, which runs on. */
export interface RemoteTerminal {
  /** The environment's name for it. */
  readonly keptId: string;
  readonly write: (data: string) => Effect.Effect<void>;
  readonly resize: (cols: number, rows: number) => Effect.Effect<void>;
  /** Once everything that came of what it printed was handed over. */
  readonly exited: Effect.Effect<TerminalEnd, TerminalGone | Environment.EnvironmentUnavailable>;
}

/** That of a terminal until a person looks at it, whose window says another. */
export const FIRST_SIZE = { cols: 120, rows: 32 };

/** A terminal that runs, as its environment has it. */
export interface RunningTerminal {
  readonly pid: number;
  readonly cols: number;
  readonly rows: number;
}

/** Gets what a terminal prints, with the offset of the chunk's first byte in all it printed. */
type OnOutput = (bytes: Uint8Array, offset: number) => void;

export interface StartTerminal {
  readonly once?: boolean;
  /** Finds the terminal again when its start was cut off before it was known. */
  readonly tag: TerminalId;
  /** The home folder without one. */
  readonly cwd: string | null;
  /** Without one, a shell for a person. */
  readonly command: string | null;
  /** The path of the shell. Without one, Bash runs the command, and a person gets the shell of the user. */
  readonly shell: string | null;
  /** Whether a command reads what is typed. */
  readonly readsInput: boolean;
  /** Reaches the program over the connection, so no list of processes shows it. */
  readonly env: Readonly<Record<string, Redacted.Redacted>>;
  readonly onOutput: OnOutput;
}

/** Terminals in environments, which run on without a connection. */
export class EnvironmentTerminals extends Context.Service<
  EnvironmentTerminals,
  {
    readonly start: (
      environment: Environment.Environment,
      options: StartTerminal,
    ) => Effect.Effect<RemoteTerminal, Environment.EnvironmentUnavailable, Scope.Scope>;
    /** The name of the terminal started with `tag`, if there is one. */
    readonly find: (
      environment: Environment.Environment,
      tag: TerminalId,
    ) => Effect.Effect<string | undefined, Environment.EnvironmentUnavailable>;
    /** Those that run there, by the environment's names for them. */
    readonly running: (
      environment: Environment.Environment,
    ) => Effect.Effect<ReadonlyMap<string, RunningTerminal>, Environment.EnvironmentUnavailable>;
    /** Hands over what it printed from `from` on, then what it prints. */
    readonly attach: (
      environment: Environment.Environment,
      options: Pick<StartTerminal, "tag" | "command" | "onOutput"> & {
        readonly keptId: string;
        readonly from: number;
      },
    ) => Effect.Effect<RemoteTerminal, TerminalGone | Environment.EnvironmentUnavailable, Scope.Scope>;
    /** Kills what runs in it and forgets it; nothing if the environment does not have it. */
    readonly kill: (
      environment: Environment.Environment,
      keptId: string,
    ) => Effect.Effect<void, Environment.EnvironmentUnavailable>;
  }
>()("@loft/server/environments/EnvironmentTerminals") {}
