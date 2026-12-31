import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AccountId } from "../Account.ts";
import { AccountStore } from "./AccountStore.ts";
import type { StoredAccount } from "./AccountStore.ts";

/** `AccountStore` in memory, over a table that whoever tests it has. */
export const accountStoreTest = (accounts: Map<AccountId, StoredAccount>) => {
  const change = (id: AccountId, said: Partial<StoredAccount>) =>
    Effect.sync(() => {
      const before = accounts.get(id);
      if (before !== undefined) {
        accounts.set(id, { ...before, ...said });
      }
    });
  return Layer.succeed(AccountStore, {
    all: Effect.sync(() => [...accounts.values()]),
    add: (account) =>
      Effect.sync(() => {
        const { teamId, userId } = account;
        const before = [...accounts.values()].find((one) => one.teamId === teamId && one.userId === userId);
        const id = before?.id ?? AccountId.make(crypto.randomUUID());
        const name = before?.name ?? account.name;
        accounts.set(id, { ...account, id, name });
        return { id, name };
      }),
    rename: (id, name) => change(id, { name }),
    setReadsDirect: (id, readsDirect) => change(id, { readsDirect }),
    remove: (id) =>
      Effect.sync(() => {
        const name = accounts.get(id)?.name;
        accounts.delete(id);
        return name;
      }),
  });
};
