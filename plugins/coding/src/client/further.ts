import type { Account, AccountId, ItemRef, ShownForge } from "../contract/Forge.ts";
import type { HostSearch } from "../contract/finding.ts";
import { searchedBy } from "./facets.ts";
import type { HostFacet } from "./facets.ts";
import type { MyFilter } from "./myFilter.ts";

// How a filter of a list goes on as a search of the hosts.

interface FurtherOptions<One> {
  readonly kind: ItemRef["kind"];
  /** Those that somebody has chosen, or all. */
  readonly accounts: ReadonlyArray<Account>;
  readonly forgeOf: (kind: Account["kind"]) => ShownForge | undefined;
  readonly facets: ReadonlyArray<HostFacet<One>>;
  readonly filter: Pick<MyFilter, "repository" | "words" | "more">;
}

export interface FurtherSearch {
  readonly account: Account;
  readonly forge: ShownForge;
  readonly wanted: { readonly accountId: AccountId } & HostSearch;
  /** What was chosen and no host can be searched by. */
  readonly unused: ReadonlyArray<string>;
  readonly nameOf: ReturnType<typeof searchedBy>["nameOf"];
}

/** What each account would be asked. None of a host where nothing was chosen, nor one that nothing narrows down. */
export function furtherOf<One>({
  kind,
  accounts,
  forgeOf,
  facets,
  filter: { repository, words, more },
}: FurtherOptions<One>): ReadonlyArray<FurtherSearch> {
  return accounts.flatMap((account) => {
    const forge = forgeOf(account.kind);
    // `https://github.com acme/app`
    const repositories = repository.flatMap((one) =>
      one.startsWith(`${account.address} `) ? [one.slice(account.address.length + 1)] : [],
    );
    const { by, unused, nameOf } = searchedBy(facets, more, account.person.login);
    const isBlank = words.trim() === "" && repositories.length === 0 && Object.keys(by).length === 0;
    if (forge?.can.includes("searches") !== true || isBlank || (repository.length > 0 && repositories.length === 0)) {
      return [];
    }
    return [
      { account, forge, unused, nameOf, wanted: { accountId: account.id, kind, text: words.trim(), repositories, by } },
    ];
  });
}
