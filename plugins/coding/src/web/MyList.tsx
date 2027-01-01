import { fits } from "@loft/plugin/client/facets";
import { useIsAway } from "@loft/plugin/client/known";
import { useViewRef } from "@loft/plugin/client/view";
import { AnchoredScroll } from "@loft/ui/AnchoredScroll";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Anchor } from "@loft/ui/anchor";
import { STEPS } from "@loft/ui/stepAlong";
import { cn } from "@loft/ui/utils";
import * as JsonText from "@loft/utils/JsonText";
import { useState } from "react";
import type { ReactNode } from "react";

import type { OfAccount } from "../CodingRpcs.ts";
import { useOverview, useSearchAgain } from "../client/coding.ts";
import { hasWords, textOf, unsaid } from "../client/facets.ts";
import type { HostFacet } from "../client/facets.ts";
import { furtherOf } from "../client/further.ts";
import { GROUPS, groupsOf } from "../client/groups.ts";
import type { Group, Work } from "../client/groups.ts";
import { together } from "../client/mine.ts";
import { inOrder } from "../client/myFilter.ts";
import { itemKey } from "../contract/Forge.ts";
import type { Ability, AccountId, ItemRef, MyIssue, MyPull } from "../contract/Forge.ts";
import { Unread } from "./listParts.tsx";
import { Further, FurtherOffer } from "./Further.tsx";
import { ListSearch } from "./ListSearch.tsx";
import { MissingOf, MyRow, NoAccount, PAGE, useMyFilter, useThreadsOn } from "./myLists.tsx";
import type { MyRowProps } from "./myLists.tsx";
import { useOnAccounts } from "./useOnAccounts.ts";

type RowOf = Omit<MyRowProps, "of" | "title" | "updatedAt" | "hasRoom" | "knownAs" | "threads">;

interface MyListProps<One extends MyPull | MyIssue> {
  /** On top of the page, on a phone. */
  readonly title: ReactNode;
  readonly data: { readonly accounts: ReadonlyArray<OfAccount<One>> } | undefined;
  readonly error: Error | null;
  /** What hosts have to have for it, and how such a host is called: "code host". */
  readonly needs: Ability;
  readonly host: string;
  readonly of: ItemRef["kind"];
  /** "pull requests" */
  readonly what: string;
  readonly areInProjects?: boolean;
  readonly sections: Readonly<Record<Group, string>>;
  readonly groupOf: (one: One, work: Work) => Group;
  readonly facets: ReadonlyArray<HostFacet<One>>;
  readonly rowOf: (one: One) => RowOf;
}

/** What is open and a person has to do with, on all their accounts: first what presses most. */
export function MyList<One extends MyPull | MyIssue>({
  title,
  data,
  error,
  needs,
  host,
  of: kind,
  what,
  areInProjects,
  sections,
  groupOf,
  facets,
  rowOf,
}: MyListProps<One>) {
  const { accounts, forgeOf, isPending } = useOverview();
  const isAway = useIsAway();
  const kept = useViewRef("scroll", Anchor);
  const all = useOnAccounts(data?.accounts ?? []);
  const filter = useMyFilter(all);
  const onAccount = together(filter.ofAccount);
  const addressAt = (id: AccountId) => accounts.find((account) => account.id === id)?.address;
  const forgeAt = (id: AccountId) => forgeOf(accounts.find((account) => account.id === id)?.kind);
  const withWords = onAccount.filter(
    (one) => filter.isWanted(one) && hasWords(textOf(one, forgeAt(one.ref.accountId)), filter.words),
  );
  const wanted = inOrder(
    withWords.filter((one) => fits(facets, one, filter.more)),
    filter.order,
  );
  const searches = furtherOf({
    kind,
    accounts: filter.ofAccount.map(({ account }) => account),
    forgeOf,
    facets,
    filter,
  });
  // Another word or filter is another search, which hosts are not asked by themselves.
  const search = JsonText.of(searches.map(({ wanted: by }) => by));
  const [asked, setAsked] = useState<string>();
  const searchAgain = useSearchAgain();
  const ask = () => {
    searchAgain();
    setAsked(search);
  };

  const threadsOn = useThreadsOn(wanted.map(({ ref }) => ref));
  const rows = wanted.map((one) => {
    const { ref } = one;
    const work = threadsOn(ref);
    const row = rowOf(one);

    return {
      ref,
      address: addressAt(ref.accountId),
      group: groupOf(one, work),
      stack: row.stack ?? work.stack,
      row: {
        ...row,
        of: ref,
        title: one.title,
        updatedAt: one.updatedAt,
        knownAs: work.knownAs,
        threads: work.threads,
      },
    };
  });
  const groups = groupsOf(rows);
  const hasRoom = rows.some(({ row }) => row.onNewThread !== undefined || row.threads.length > 0);

  if (!isAway && !isPending && !accounts.some((account) => forgeOf(account.kind)?.can.includes(needs) === true)) {
    return <NoAccount says={`No ${host} is connected yet.`} />;
  }
  const isUnread = all.length > 0 && all.every(({ isRead, problem }) => !isRead && problem === null);
  if (data === undefined || isUnread) {
    return (
      <div className={cn(PAGE, "flex h-full flex-col max-md:pb-20")}>
        {title}
        <Unread error={error} />
      </div>
    );
  }
  return (
    <AnchoredScroll
      kept={kept}
      {...STEPS}
      className="h-full overflow-y-auto overscroll-y-contain pb-32 md:pb-8"
      contentClassName={PAGE}
    >
      {title}
      {all.length > 0 && (
        <ListSearch
          what={what}
          filter={filter}
          all={all}
          items={onAccount}
          facets={facets}
          areInProjects={areInProjects}
          onEnter={ask}
        />
      )}
      {rows.length === 0 && all.every(({ problem }) => problem === null) && (
        <p className="px-2 py-2 text-muted-foreground max-md:text-base">
          {all.length === 0 ? `No ${host} is connected in this zone.` : filter.isAny ? `No open ${what}` : "No results"}
        </p>
      )}
      {GROUPS.map((group) => (
        <Section key={group} name={sections[group]} count={groups[group].length}>
          {groups[group].map(({ ref, row, stack }) => (
            <MyRow key={`${ref.accountId} ${ref.repository} ${ref.number}`} hasRoom={hasRoom} {...row} stack={stack} />
          ))}
        </Section>
      ))}
      {unsaid(facets, withWords, filter.more).map(({ what: about, count }) => (
        <p key={about} className="px-2 pt-3 text-sm text-muted-foreground">
          {count === 1
            ? `1 more isn’t shown, because its host doesn’t list its ${about}.`
            : `${count} more aren’t shown, because their host doesn’t list their ${about}.`}
        </p>
      ))}
      {searches.length > 0 &&
        (asked === search ? (
          <Further
            searches={searches}
            above={new Set(wanted.map(({ ref }) => itemKey(addressAt(ref.accountId), ref)))}
          />
        ) : (
          <FurtherOffer searches={searches} words={filter.words} onAsk={ask} />
        ))}
      <MissingOf all={filter.ofAccount} />
    </AnchoredScroll>
  );
}

interface SectionProps {
  readonly name: string;
  readonly count: number;
  readonly children: ReactNode;
}

function Section({ name, count, children }: SectionProps) {
  const [open, setOpen] = useState(true);

  if (count === 0) {
    return null;
  }

  return (
    <section aria-label={name} className="mt-2">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
          className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-2 text-sm font-medium text-muted-foreground outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:min-h-8"
        >
          <FoldChevron isOpen={open} className="size-4" />
          {name}
          <span className="text-xs text-faint-foreground tabular-nums">{count}</span>
        </button>
      </h2>
      <Fold open={open}>{children}</Fold>
    </section>
  );
}
