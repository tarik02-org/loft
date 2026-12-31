import { ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { AddVault, ChangeVault, Lasting, Part, Vault, VaultId, VaultProblem } from "./Vault.ts";

const one = { id: VaultId };

/** What the app asks of the plugin. */
export class BitwardenRpcs extends RpcGroup.make(
  Rpc.make("vaults", { success: Schema.Array(Vault) }),
  /** How each does, as far as this server has asked it. */
  Rpc.make("statuses", { success: ConnectionStatuses }),
  /** Signs in, and opens it. The first time, Loft fetches Bitwarden's own program for it. */
  Rpc.make("add", { payload: AddVault, success: Vault, error: VaultProblem }),
  /** The folders and collections of one that is open. */
  Rpc.make("parts", { payload: one, success: Schema.Array(Part), error: VaultProblem }),
  Rpc.make("change", { payload: ChangeVault, error: VaultProblem }),
  Rpc.make("unlock", {
    payload: { ...one, password: Schema.RedactedFromValue(Schema.NonEmptyString), lasting: Lasting },
    error: VaultProblem,
  }),
  Rpc.make("lock", { payload: one }),
  /** Looks at the server for what has changed. */
  Rpc.make("sync", { payload: one, error: VaultProblem }),
  Rpc.make("remove", { payload: one }),
) {}
