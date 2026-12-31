import { Rejected } from "@loft/domain/error";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

/** A `UsageLimit` as it was heard last. */
export const HeardLimit = Schema.Struct({
  pool: Schema.NullOr(Schema.String),
  models: Schema.NullOr(Schema.Array(Schema.String)),
  window: Schema.NullOr(Schema.Finite),
  used: Schema.NullOr(Schema.Finite),
  until: Schema.NullOr(Schema.Finite),
  isReached: Schema.Boolean,
  heardAt: Schema.Finite,
});
export type HeardLimit = typeof HeardLimit.Type;

/** From here on what was heard is old: it is said with its time, and asked for anew as the page opens. */
export const OLD_AFTER = Duration.toMillis("5 minutes");

/** Why limits are asked for: models are shown, a person has opened the page, or has pressed Check there. */
export const Occasion = Schema.Literals(["models", "page", "check"]);
export type Occasion = typeof Occasion.Type;

export const AccountLimits = Schema.Struct({
  /** By `key` the whole name can be asked for. `masked` is what is shown until then. */
  account: Schema.NullOr(Schema.Struct({ key: Schema.String, masked: Schema.String })),
  limits: Schema.Array(HeardLimit),
  /** Why they could not be asked for anew, if a person can do something about it. */
  problems: Schema.Array(Schema.String),
});
export type AccountLimits = typeof AccountLimits.Type;

export const ProviderLimits = Schema.Struct({ provider: Schema.String, accounts: Schema.Array(AccountLimits) });
export type ProviderLimits = typeof ProviderLimits.Type;

/** What is known of the limits of providers. */
export class LimitRpcs extends RpcGroup.make(
  Rpc.make("limits", {
    success: Schema.Struct({
      heard: Schema.Array(ProviderLimits),
      /** The providers that can be asked, whether they have said anything yet or not. */
      asked: Schema.Array(Schema.String),
    }),
  }),
  /**
   * Has them asked anew, and answers once they have. One that has said its limits of now is asked again after a minute at
   * the earliest. No program is started where only models are shown.
   */
  Rpc.make("askLimits", { payload: { occasion: Occasion }, success: Schema.Void }),
  /** The whole name of an account, for a person who wants to see it. */
  Rpc.make("accountName", { payload: { key: Schema.String }, success: Schema.String, error: Rejected }),
) {}
