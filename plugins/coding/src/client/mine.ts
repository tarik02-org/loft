import type { OfAccount } from "../CodingRpcs.ts";
import { itemKey } from "../contract/Forge.ts";
import type { Account, MyIssue, MyPull } from "../contract/Forge.ts";

type Mine = MyPull | MyIssue;
const FIRST: Readonly<Record<Mine["why"], number>> = { asked: 0, assigned: 0, own: 1, other: 2 };

export interface MineOf<One> extends OfAccount<One> {
  readonly account: Pick<Account, "address">;
}

/** What several accounts have to do with, the last changed first. One that several see is there once, by what presses most. */
export function together<One extends Mine>(all: ReadonlyArray<MineOf<One>>): ReadonlyArray<One> {
  const byKey = new Map<string, One>();
  for (const { account, items } of all) {
    for (const one of items) {
      const key = itemKey(account.address, one.ref);
      const known = byKey.get(key);
      if (known === undefined || FIRST[one.why] < FIRST[known.why]) {
        byKey.set(key, one);
      }
    }
  }
  return [...byKey.values()].toSorted((one, other) => other.updatedAt - one.updatedAt);
}

/** How many wait for review or merge; nothing while one of the accounts may have others by now. */
export const waitingAmong = (all: ReadonlyArray<MineOf<MyPull>>): number | undefined =>
  all.length > 0 && all.every(({ isCurrent }) => isCurrent)
    ? together(all).filter(
        ({ why, state, checked, merging }) =>
          why === "asked" || (why === "own" && state === "open" && checked === "passing" && merging === "possible"),
      ).length
    : undefined;
