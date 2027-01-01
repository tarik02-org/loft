import type * as Environment from "@loft/domain/Environment";
import type { OnPrinted, Program, ProgramStart } from "@loft/plugin/server/EnvironmentProvider";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { FileFailed } from "./EnvironmentFiles.ts";
import type { StartOptions } from "./runningPrograms.ts";

export interface PrintOptions {
  /** The folder to run it in; one that is no full path starts at the home folder. */
  readonly cwd: string;
  /** Beside the variables there are. */
  readonly env?: Readonly<Record<string, string>>;
  readonly timeout: Duration.Duration;
  /** In characters. */
  readonly maxSize: number;
  /** What it reads; nothing without it. */
  readonly input?: string;
}

export interface Printed {
  readonly exitCode: number;
  readonly text: string;
  /** Whether `text` is only the beginning. */
  readonly isCut: boolean;
  /** What it said beside that. */
  readonly error: string;
}

/** Runs programs in environments, without a shell and without a terminal. */
export class EnvironmentPrograms extends Context.Service<
  EnvironmentPrograms,
  {
    /**
     * Runs a program without a shell and without a terminal, for what it prints. It may end with any exit code, and fails
     * if what it printed was lost.
     */
    readonly print: (
      environment: Environment.Environment,
      argv: ReadonlyArray<string>,
      options: PrintOptions,
    ) => Effect.Effect<Printed, Environment.EnvironmentUnavailable | FileFailed>;
    /** What a program printed that is there on most systems; nothing if it is not, or did not do it. */
    readonly printedBy: (
      environment: Environment.Environment,
      argv: ReadonlyArray<string>,
    ) => Effect.Effect<string | undefined, Environment.EnvironmentUnavailable | FileFailed>;
    /**
     * Runs a program with plain pipes to it, until the scope closes. Its end is a failure if what it printed was lost.
     */
    readonly open: (
      environment: Environment.Environment,
      start: ProgramStart,
      on: OnPrinted,
      options?: StartOptions,
    ) => Effect.Effect<
      Program<Environment.EnvironmentUnavailable> & { readonly pid: number; readonly kill: Effect.Effect<void> },
      Environment.EnvironmentUnavailable,
      Scope.Scope
    >;
    /** The same with a command, which Bash runs. */
    readonly openCommand: (
      environment: Environment.Environment,
      start: Omit<ProgramStart, "argv"> & { readonly command: string },
      on: OnPrinted,
    ) => Effect.Effect<Program<Environment.EnvironmentUnavailable>, Environment.EnvironmentUnavailable, Scope.Scope>;
  }
>()("@loft/server/environments/EnvironmentPrograms") {}
