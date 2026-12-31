import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { StoreName } from "@loft/domain/Credential";
import type { Zones } from "@loft/domain/Zones";

import type { ChangeVault, Lasting, Part, Vault, VaultId } from "../Vault.ts";

export interface NewVault {
  readonly id: VaultId;
  /** No other has it. */
  readonly name: StoreName;
  readonly address: string;
  readonly email: string;
  readonly zones: Zones;
  readonly lasting: Lasting;
  /** What opens it, sealed. */
  readonly session: Uint8Array;
}

/** A login or key of a vault, by what Bitwarden calls it and by its name in Loft. What is known of it is sealed. */
export interface StoredLogin {
  readonly itemId: string;
  readonly name: string;
  readonly known: Uint8Array;
}

/** The vaults with their logins, as they are kept: it seals nothing and opens nothing. */
export class VaultStore extends Context.Service<
  VaultStore,
  {
    /** The oldest first. One whose time is over is locked, also before `lockOver` has said so. */
    readonly list: Effect.Effect<ReadonlyArray<Vault>>;
    /** Nothing while it is locked. */
    readonly sessionOf: (id: VaultId) => Effect.Effect<Uint8Array | undefined>;
    /** One that is open, and of which nothing is chosen yet. */
    readonly add: (vault: NewVault) => Effect.Effect<void>;
    readonly change: (wanted: ChangeVault) => Effect.Effect<void>;
    readonly unlock: (id: VaultId, session: Uint8Array, lasting: Lasting) => Effect.Effect<void>;
    readonly lock: (id: VaultId) => Effect.Effect<void>;
    /** Locks those whose time is over, and says which. */
    readonly lockOver: Effect.Effect<ReadonlyArray<VaultId>>;
    /** With its logins. Says whether it was there. */
    readonly remove: (id: VaultId) => Effect.Effect<boolean>;
    /** Whether it is of this part still, which nobody changes until the transaction is over. */
    readonly holdsPart: (id: VaultId, part: Part | null) => Effect.Effect<boolean>;
    readonly noteProblem: (id: VaultId, words: string | null) => Effect.Effect<void>;
    /** By their names. */
    readonly loginsOf: (id: VaultId) => Effect.Effect<ReadonlyArray<StoredLogin>>;
    /** One that is there keeps its name. */
    readonly putLogin: (id: VaultId, login: StoredLogin) => Effect.Effect<void>;
    /** Forgets all but these. */
    readonly keepLogins: (id: VaultId, itemIds: ReadonlyArray<string>) => Effect.Effect<void>;
  }
>()("@loft/plugin-bitwarden/server/VaultStore") {}
