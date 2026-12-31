import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

/** How fresh the data is, and what is asked for it. */
export const Freshness = Schema.Struct({
  /** Whether it is asked for by itself. */
  isOn: Schema.Boolean,
  /** Without the scheme; `null` where the server's configuration forbids to ask. */
  host: Schema.NullOr(Schema.String),
  /** The day of the data that came with this version of Loft. */
  taken: Schema.String,
  /** When models.dev has answered last. */
  refreshedAt: Schema.NullOr(Schema.String),
  problem: Schema.NullOr(Schema.String),
  /** The services that are asked about, by their names at models.dev; `null` where no provider is set up. */
  services: Schema.NullOr(Schema.Array(Schema.String)),
});
export type Freshness = typeof Freshness.Type;

/** What the app asks. */
export class ModelsDevRpcs extends RpcGroup.make(
  Rpc.make("freshness", { success: Freshness }),
  Rpc.make("turn", { payload: { isOn: Schema.Boolean } }),
  Rpc.make("refresh"),
) {}
