import { StoreName } from "@loft/domain/Credential";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as FreeName from "@loft/utils/FreeName";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

import { PLUGIN } from "../Vault.ts";
import type { AddVault, Lasting, VaultId } from "../Vault.ts";
import { problem } from "./problem.ts";
import { VaultStore } from "./VaultStore.ts";

const sessionPlace = (id: VaultId) => `session:${id}`;

/** The vaults as they are kept, each with its session while it is open. */
export const makeVaultTable = Effect.fn("makeVaultTable")(function* () {
  const store = yield* VaultStore;
  const keychain = yield* Keychain;

  return {
    get: Effect.fnUntraced(function* (id: VaultId) {
      return (
        (yield* store.list).find((one) => one.id === id) ??
        (yield* problem("This Bitwarden was removed from the settings"))
      );
    }),
    /** Nothing while it is locked. */
    sessionOf: Effect.fnUntraced(function* (id: VaultId) {
      const session = yield* store.sessionOf(id);
      return session === undefined ? Option.none() : yield* keychain.open(sessionPlace(id), session);
    }),
    /** An open one, by a name that no other has. */
    add: Effect.fnUntraced(function* (
      id: VaultId,
      { address, zones, lasting }: Pick<AddVault, "address" | "zones" | "lasting">,
      { session, email }: { readonly session: Redacted.Redacted; readonly email: string },
    ) {
      const taken = new Set((yield* store.list).map(({ name }): string => name));
      const name = StoreName.make(FreeName.among(taken, PLUGIN));
      const sealed = yield* keychain.seal(sessionPlace(id), session);
      yield* store.add({ id, name, address, email, zones, lasting, session: sealed });
    }),
    unlock: Effect.fnUntraced(function* (id: VaultId, session: Redacted.Redacted, lasting: Lasting) {
      yield* store.unlock(id, yield* keychain.seal(sessionPlace(id), session), lasting);
    }),
  };
});
export type VaultTable = Effect.Success<ReturnType<typeof makeVaultTable>>;
