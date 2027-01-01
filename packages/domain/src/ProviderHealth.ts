import * as Schema from "effect/Schema";

import { ModelId } from "./Model.ts";
import { FailureKind } from "./Thread.ts";

const ProviderFailure = FailureKind.pick(["transient", "rate_limit", "overloaded", "quota", "auth"]);
export const isProviderFailure = Schema.is(ProviderFailure);

export const HealthKey = Schema.Struct({
  provider: Schema.String,
  /** The full ID, or null where the provider itself cannot answer. */
  model: Schema.NullOr(ModelId),
});
export type HealthKey = typeof HealthKey.Type;

/** A healthy model has no entry. */
export const ProviderIssue = Schema.Struct({
  ...HealthKey.fields,
  state: Schema.Literals(["cooling", "half_open", "auth_broken"]),
  reason: ProviderFailure,
  failures: Schema.Int,
  /** Milliseconds since the epoch, or null until somebody resets it. */
  until: Schema.NullOr(Schema.Finite),
});
export type ProviderIssue = typeof ProviderIssue.Type;
