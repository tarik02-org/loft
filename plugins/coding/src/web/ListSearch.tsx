import { chosenAs, facetOf, groupsOf, valueOf } from "@loft/plugin/client/facets";
import { ListSearch as Search } from "@loft/plugin/kit/ListSearch";
import { Select } from "@loft/ui/select";
import { ArrowDownUpIcon } from "lucide-react";

import type { HostFacet } from "../client/facets.ts";
import type { Order } from "../client/myFilter.ts";
import { accountName } from "../contract/Forge.ts";
import type { Account, ItemRef } from "../contract/Forge.ts";
import { RepositoryFilter } from "./myLists.tsx";
import type { useMyFilter } from "./myLists.tsx";

const ACCOUNT = "account";
const ORDERS: ReadonlyArray<readonly [Order, string]> = [
  ["updated", "Recently updated"],
  ["oldest", "Least recently updated"],
  ["repository", "By repository"],
];

interface ListSearchProps<One> {
  /** "pull requests" */
  readonly what: string;
  readonly filter: ReturnType<typeof useMyFilter>;
  readonly all: ReadonlyArray<{ readonly account: Account }>;
  /** What there is on the chosen accounts. */
  readonly items: ReadonlyArray<One & { readonly ref: ItemRef }>;
  readonly facets: ReadonlyArray<HostFacet<One>>;
  readonly areInProjects?: boolean | undefined;
  /** Goes on where the list ends. */
  readonly onEnter: () => void;
}

/** What makes a list shorter: words, repositories, and all else that is known of what is in it. */
export function ListSearch<One>({ what, filter, all, items, facets, areInProjects, onEnter }: ListSearchProps<One>) {
  const { more, account, order, change } = filter;
  const accounts = {
    heading: "Account",
    options: all.map((one) => [chosenAs(ACCOUNT, one.account.id), accountName(one.account)] as const),
  };
  const orderName = ORDERS.find(([id]) => id === order)?.[1];
  return (
    <Search
      what={what}
      words={filter.words}
      onWords={(words) => {
        change({ words });
      }}
      onEnter={onEnter}
      groups={[...groupsOf(facets, items, more), accounts]}
      chosen={[...account.map((id) => chosenAs(ACCOUNT, id)), ...more]}
      onChoose={(next) => {
        change({
          account: next.filter((one) => facetOf(one) === ACCOUNT).map(valueOf),
          more: next.filter((one) => facetOf(one) !== ACCOUNT),
        });
      }}
      end={
        <Select
          aria-label={`Order: ${orderName}`}
          says={
            <>
              <ArrowDownUpIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
              <span className="max-sm:hidden">{orderName}</span>
            </>
          }
          className="sm:ms-auto"
          options={ORDERS}
          value={order}
          onChange={(next) => {
            change({ order: next });
          }}
        />
      }
    >
      <RepositoryFilter filter={filter} items={items} areInProjects={areInProjects} />
    </Search>
  );
}
