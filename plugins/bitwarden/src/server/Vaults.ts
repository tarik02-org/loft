import type { ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import type { CredentialRef } from "@loft/domain/Credential";
import type { Passkey } from "@loft/domain/Passkey";
import type { CredentialToKeep, PasswordPlace, PlacedCredential } from "@loft/plugin/server/PasswordPlaces";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import type { AddVault, ChangeVault, Lasting, Part, Vault, VaultId, VaultProblem } from "../Vault.ts";

type Opened = Effect.Success<ReturnType<PasswordPlace["open"]>>;

/** The Bitwardens that Loft has credentials from. */
export class Vaults extends Context.Service<
  Vaults,
  {
    readonly list: Effect.Effect<ReadonlyArray<Vault>>;
    /** How each does, as far as this server has asked it. */
    readonly statuses: Effect.Effect<ConnectionStatuses>;
    readonly add: (wanted: AddVault) => Effect.Effect<Vault, VaultProblem>;
    readonly parts: (id: VaultId) => Effect.Effect<ReadonlyArray<Part>, VaultProblem>;
    readonly change: (wanted: ChangeVault) => Effect.Effect<void, VaultProblem>;
    readonly unlock: (id: VaultId, password: Redacted.Redacted, lasting: Lasting) => Effect.Effect<void, VaultProblem>;
    readonly lock: (id: VaultId) => Effect.Effect<void>;
    readonly sync: (id: VaultId) => Effect.Effect<void, VaultProblem>;
    readonly remove: (id: VaultId) => Effect.Effect<void>;
    /** Locks those whose time is over. */
    readonly lockOver: Effect.Effect<void>;
    /** Also while it is locked. */
    readonly credentials: (id: VaultId) => Effect.Effect<ReadonlyArray<PlacedCredential>>;
    readonly open: (id: VaultId, ref: CredentialRef) => Effect.Effect<Opened, VaultProblem>;
    readonly keep: (id: VaultId, credential: CredentialToKeep) => Effect.Effect<void, VaultProblem>;
    readonly setPassword: (
      id: VaultId,
      ref: CredentialRef,
      password: Redacted.Redacted,
    ) => Effect.Effect<void, VaultProblem>;
    /** Beside what the login has, or with its new count if it is there. */
    readonly keepPasskey: (id: VaultId, ref: CredentialRef, passkey: Passkey) => Effect.Effect<void, VaultProblem>;
    readonly codeNow: (id: VaultId, ref: CredentialRef) => Effect.Effect<Redacted.Redacted | undefined, VaultProblem>;
  }
>()("@loft/plugin-bitwarden/server/Vaults") {}
