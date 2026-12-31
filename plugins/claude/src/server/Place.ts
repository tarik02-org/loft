import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { ModelId } from "@loft/domain/Model";
import type { EngineFailed } from "@loft/engine/Engine";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import type { Launch } from "./isolation.ts";
import type { LimitInfo } from "./said.ts";

/** Why no program can work with a model now, for a person. */
export class Unreached extends Schema.TaggedError<Unreached>()("Unreached", {
  reason: Schema.String,
  /** It may be otherwise later, whatever is asked. */
  isUnable: Schema.Boolean,
}) {
  override get message(): string {
    return this.reason;
  }
}

/** Where a program runs, until the scope closes that it was made in. */
export interface Seat {
  /** Where the program is, its folder and its variables, and how it is started if the SDK does not do that. */
  readonly options: Pick<Options, "cwd" | "env" | "pathToClaudeCodeExecutable" | "spawnClaudeCodeProcess" | "stderr">;
  /** Ends it at once, and without a word. */
  readonly end: Effect.Effect<void>;
}

/** A program that somebody signed in to. It has the record of its sessions, and Loft only what it needs to know of them. */
export interface Account {
  /** What a person calls it: the IDs of its models begin with that. */
  readonly harness: string;
  /** The name of the environment that it is in. */
  readonly host: string;
}

/** What programs that run for an account know of its plan: `askingPlans.ts`. */
export interface AccountPlan {
  /** Until the scope closes, this program can be asked. */
  readonly runs: (usage: Effect.Effect<unknown, EngineFailed>) => Effect.Effect<void, never, Scope.Scope>;
  /** It said something of a limit. */
  readonly said: (info: LimitInfo) => void;
}

/** A model as programs get to it. */
export interface Reached {
  /** Whose model it is: what the IDs of all models there begin with. */
  readonly provider: string;
  /** The name that it has there. */
  readonly modelId: string;
  /** Nothing with the key of a provider. */
  readonly account?: Account;
  /** Where there is an account. */
  readonly plan?: AccountPlan;
  /** `onStderr` gets what the program prints of its troubles. */
  readonly seat: (launch: Launch, onStderr: (text: string) => void) => Effect.Effect<Seat, Unreached, Scope.Scope>;
}

/** Where the programs of sessions run, and by what they get to their models. */
export interface Place {
  readonly reach: (model: ModelId) => Effect.Effect<Reached, Unreached>;
  /** The program that somebody signed in to which has the sessions with this model; nothing if Loft has them. */
  readonly keeperOf: (model: ModelId) => Effect.Effect<string | undefined>;
  /** Deletes what the program there has of a session, if it can be reached. */
  readonly forget: (harness: string, native: string) => Effect.Effect<void>;
}
