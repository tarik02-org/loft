import * as Schema from "effect/Schema";

import { wholeIn } from "./limits.ts";
import { Effort } from "./Model.ts";
import { Which } from "./Restriction.ts";

/** In tokens. Less leaves an agent no room for its instructions and tools. */
const CONTEXT = { min: 32_000, max: 100_000_000 } as const;
/** How much of a model's window a conversation may take before it is summed up. More than the model takes in is all. */
export const Context = wholeIn(CONTEXT);

/** For how long a provider keeps what a model has read, in minutes. What a model has for that is in `Model.lifetimes`. */
export const Lifetime = wholeIn({ min: 1, max: 7 * 24 * 60 });

/** The options of an engine alone, by its schema. */
const EngineOptions = Schema.Record(Schema.String, Schema.Json);

/** How models work where nobody chooses. What is left out is as a wider place says, or as is usual for the model. */
export const ModelSettings = Schema.Struct({
  effort: Schema.optionalKey(Effort),
  context: Schema.optionalKey(Context),
  cache: Schema.optionalKey(Lifetime),
  /** The same for subagents: none of them takes that of an agent. */
  subagentCache: Schema.optionalKey(Lifetime),
  /** By the ID of the engine that has them. */
  options: Schema.optionalKey(Schema.Record(Schema.String, EngineOptions)),
});
export type ModelSettings = typeof ModelSettings.Type;

/** The most that may be chosen for some models. */
export const Limit = Schema.Struct({
  models: Which,
  most: Schema.Union([Schema.Struct({ effort: Effort }), Schema.Struct({ context: Context })]),
});
export type Limit = typeof Limit.Type;
