import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import type { Command } from "effect/process/ChildProcess";
import type { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

import { Caller } from "./Caller.ts";

export interface Options {
  readonly at?: string | undefined;
  /** Environment variables filled from credential names, for all stages. */
  readonly credentials?: Readonly<Record<string, string>> | undefined;
}

/** A terminal has one output, not separate pipes. */
export interface TerminalResult {
  readonly output: string;
  readonly exitCode: number;
  readonly note?: string;
}

export interface Commands {
  /** The main or only environment unless named. The caller owns the scope of each process. */
  readonly spawner: (options?: Options) => Effect.Effect<ChildProcessSpawner["Service"], Tool.ToolFailure>;
  /** One kept terminal per repeatable tool call. Enter again with the same command after a restart. */
  readonly startOrAttach: (
    command: Command,
    options?: Options & { readonly timeoutSeconds?: number },
  ) => Effect.Effect<TerminalResult, Tool.ToolFailure>;
}

export const Commands = Effect.gen(function* () {
  const { commands } = yield* Caller;
  return commands ?? (yield* Tool.failed("Run commands inside a plugin tool call."));
});
