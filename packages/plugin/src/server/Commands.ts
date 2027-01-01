import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";

import { Caller } from "./Caller.ts";

export interface Options {
  readonly at?: string | undefined;
  readonly cwd?: string | undefined;
  /** Seconds. Without it there is no timeout. */
  readonly timeout?: number | undefined;
  /** Names of environment variables and the credentials to fill them with. */
  readonly credentials?: Readonly<Record<string, string>> | undefined;
}

export interface Result {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  /** Whether only the end of either stream is here. */
  readonly isCut: boolean;
}

type Answer = Effect.Effect<Result, Tool.ToolFailure>;

/** A foreground program in an environment of the calling thread. */
export interface Commands {
  readonly run: (options: Options & { readonly argv: readonly [string, ...string[]] }) => Answer;
  readonly shell: (options: Options & { readonly command: string }) => Answer;
}

export const Commands = Effect.gen(function* () {
  const { commands } = yield* Caller;
  return commands ?? (yield* Tool.failed("Run commands inside a plugin tool call."));
});
