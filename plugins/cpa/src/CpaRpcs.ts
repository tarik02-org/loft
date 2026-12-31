import { CredentialRef } from "@loft/domain/Credential";
import { Rejected } from "@loft/domain/error";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

export const PLUGIN = "cpa";
/** What the server's half tells of, and so the second word of the keys by which the app keeps it. */
export const TOPICS = { keys: "keys" } as const;

/** The key for the management of a CLIProxyAPI, which a person has added as a provider. */
export const ManagementKey = Schema.Struct({
  /** The name of the provider. */
  provider: Schema.String,
  credential: CredentialRef,
});
export type ManagementKey = typeof ManagementKey.Type;

export class CpaRpcs extends RpcGroup.make(
  Rpc.make("keys", { success: Schema.Array(ManagementKey) }),
  /** Tries it first, so one that does not work is not kept. */
  Rpc.make("save", { payload: ManagementKey, error: Rejected }),
  Rpc.make("remove", { payload: { provider: Schema.String } }),
) {}
