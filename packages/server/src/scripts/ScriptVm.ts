import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

/** What a script was begun with. Begun again with the same, and given the same answers, it makes the same calls. */
export interface ScriptStart {
  readonly seed: number;
  /** What its clock shows until the first answer, in milliseconds since the epoch. */
  readonly startedAt: number;
  /** The tools it sees, by the names it calls them by. */
  readonly tools: ReadonlyArray<string>;
}

/** A call by a script, by its number: the first is 1. */
export interface MadeCall {
  readonly n: number;
  readonly name: string;
  readonly input: Schema.Json;
}

export interface CallAnswer {
  readonly n: number;
  /** When it came, which is what the script's clock shows from then on. */
  readonly at: number;
  /** A text, or what else a tool answers. Of an error, what it says. */
  readonly value: Schema.Json;
  readonly isError: boolean;
}

export interface ScriptEnd {
  readonly isError: boolean;
  /** What it returned, or why it failed. Nothing if it returned nothing. */
  readonly text: string | undefined;
  readonly printed: ReadonlyArray<string>;
}

/** What is heard of a script, in order. */
export type Heard =
  | { readonly _tag: "Called"; readonly call: MadeCall }
  /** It has done all it can do with the answers that it has, and waits for the next. */
  | { readonly _tag: "Rests" }
  | { readonly _tag: "Ended"; readonly end: ScriptEnd };

/** The name of the function that finds tools, which a script calls like one. */
export const API = "api";
/** That of the one that hands out a result: `[value, { wake }]`. */
export const EMIT = "emit";
export const SAY = "say";
export const DONE = "done";
/** A call that can be stopped: `[tag, tool, input, deadline]`, where the last one is a time or `null`. */
export const STOPPABLE = "stoppable";
/** Stops the one with a tag: `[tag]`. It is a call too, so a script that runs again stops the same one again. */
export const STOP = "stop";

/**
 * Runs scripts away from the server's own thread, where they reach nothing but their tools. It keeps nothing: whoever
 * opens it gives it all answers again, one after another, each once it rests.
 */
export class ScriptVm extends Context.Service<
  ScriptVm,
  {
    readonly open: (options: {
      readonly code: string;
      readonly start: ScriptStart;
      readonly heard: (heard: Heard) => void;
    }) => Effect.Effect<{ readonly answer: (answer: CallAnswer) => void }, never, Scope.Scope>;
  }
>()("@loft/server/scripts/ScriptVm") {}
