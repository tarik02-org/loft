import * as Schema from "effect/Schema";

import { PLUGIN_ID } from "./limits.ts";

/** What runs an agent, such as `pi`. */
export const EngineId = Schema.String.check(Schema.isPattern(new RegExp(`^${PLUGIN_ID}$`))).pipe(
  Schema.brand("EngineId"),
);
export type EngineId = typeof EngineId.Type;

/** Loft's ID of a session of an engine, which is the engine's memory of a branch. The engine may have a name of its own for it. */
export const EngineSessionId = Schema.String.pipe(Schema.brand("EngineSessionId"));
export type EngineSessionId = typeof EngineSessionId.Type;

/** The kinds of tokens that are counted apart, as each has a price of its own. */
export const Tokens = Schema.Struct({
  input: Schema.Finite,
  output: Schema.Finite,
  cacheRead: Schema.Finite,
  cacheWrite: Schema.Finite,
});
export type Tokens = typeof Tokens.Type;

/** What a model was given and gave, in tokens. */
export const Usage = Schema.Struct({
  ...Tokens.fields,
  /** In US dollars; `null` where the price of any of it is not known. */
  cost: Schema.NullOr(Schema.Finite),
});
export type Usage = typeof Usage.Type;

/** By the model's ID. */
export const UsageByModel = Schema.Record(Schema.String, Usage);
export type UsageByModel = typeof UsageByModel.Type;

/** An engine as people see it. */
export const EngineInfo = Schema.Struct({
  id: EngineId,
  name: Schema.String,
  /** What can be set of it alone, as a JSON Schema of an object, for a form. */
  options: Schema.JsonObject,
});
export type EngineInfo = typeof EngineInfo.Type;
