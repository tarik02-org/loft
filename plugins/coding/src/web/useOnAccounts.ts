import { useIsUsableHere } from "@loft/plugin/kit/usableHere";

import { useOverview } from "../client/coding.ts";
import type { AccountId } from "../contract/Forge.ts";

/** What accounts have, each with its account, of those that can be used in the zone that is shown. */
export function useOnAccounts<Of extends { readonly accountId: AccountId }>(all: ReadonlyArray<Of>) {
  const { accounts } = useOverview();
  const isUsableHere = useIsUsableHere();
  return all.flatMap((one) =>
    accounts
      .filter(({ id, credential }) => id === one.accountId && isUsableHere(credential))
      .map((account) => Object.assign({ account }, one)),
  );
}
