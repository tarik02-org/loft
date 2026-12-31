import { Button } from "@loft/ui/button";
import { Keys } from "@loft/ui/kbd";
import { Segments } from "@loft/ui/segments";
import { Spinner } from "@loft/ui/spinner";
import { STEP } from "@loft/ui/stepAlong";
import * as Listed from "@loft/utils/Listed";
import { SearchIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { useFound } from "../client/coding.ts";
import type { FurtherSearch } from "../client/further.ts";
import { stateWord } from "../client/words.ts";
import { accountName, itemKey } from "../contract/Forge.ts";
import type { ItemRef } from "../contract/Forge.ts";
import type { FoundItem, HostFound } from "../contract/finding.ts";
import { markOf } from "./marks.ts";
import { MyRow, useThreadsOn } from "./myLists.tsx";
import { lookOf } from "./presentation.tsx";

const STATES = [
  { id: "all", name: "All" },
  { id: "open", name: "Open" },
  { id: "closed", name: "Closed" },
] as const;

interface OfferProps {
  readonly searches: ReadonlyArray<FurtherSearch>;
  readonly words: string;
  readonly onAsk: () => void;
}

/** Leads from the list to the hosts. They are asked only by this: they take few searches in a minute. */
export const FurtherOffer = ({ searches, words, onAsk }: OfferProps) => (
  <button
    type="button"
    {...STEP}
    className="mt-3 flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-2 text-start text-sm outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:min-h-12 max-md:text-base"
    onClick={onAsk}
  >
    <SearchIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
    <span className="min-w-0 flex-1 wrap-anywhere">
      Search {Listed.and([...new Set(searches.map(({ forge }) => forge.name))])}
      {words.trim() !== "" && ` for “${words.trim()}”`}
      <span className="text-muted-foreground"> · also closed, and what doesn’t concern you</span>
    </span>
    <Keys className="max-md:hidden" keys={["Enter"]} />
  </button>
);

interface FurtherProps {
  readonly searches: ReadonlyArray<FurtherSearch>;
  /** What the list above has, by `itemKey`. */
  readonly above: ReadonlySet<string>;
}

/** What hosts have found, account by account. */
export function Further({ searches, above }: FurtherProps) {
  const [state, setState] = useState<(typeof STATES)[number]["id"]>("all");
  const answers = useFound(searches.map(({ wanted }) => (state === "all" ? wanted : { ...wanted, state })));
  const seen = new Set(above);
  const parts = searches.map(({ account, ...search }, at) => {
    const answer = answers[at];
    // Several accounts may see the same one.
    const items = (answer?.data?.items ?? []).filter(({ ref }) => {
      const key = itemKey(account.address, ref);
      const isNew = !seen.has(key);
      seen.add(key);
      return isNew;
    });
    return { ...search, account, answer, items };
  });
  const threadsOn = useThreadsOn(parts.flatMap(({ items }) => items.map(({ ref }) => ref)));
  return (
    <section aria-label="Found on hosts" className="mt-3 border-t pt-2">
      {parts.map(({ account, forge, unused, nameOf, answer, items }, at) => {
        const { data, error = null, isFetching = true } = answer ?? {};
        const Mark = markOf(account.kind);
        const left = [...unused, ...(data?.unused.map(nameOf) ?? [])];
        return (
          <div key={account.id} className="pb-3">
            <Head
              mark={<Mark className="size-4 shrink-0" />}
              name={accountName(account)}
              says={isFetching ? <Spinner size="sm" tone="muted" /> : data === undefined ? null : countOf(data, items)}
            >
              {at === 0 && <Segments label="State" value={state} options={STATES} onChange={setState} />}
            </Head>
            {error !== null && !isFetching && (
              <p className="flex flex-wrap items-center gap-2 px-2 text-sm wrap-anywhere text-error-foreground">
                {error.message}
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    void answer?.refetch();
                  }}
                >
                  Try again
                </Button>
              </p>
            )}
            {left.length > 0 && items.length > 0 && (
              <p className="px-2 pb-1 text-sm text-muted-foreground">
                {forge.name} can’t search by {Listed.or(left)}, so more may be found than you chose.
              </p>
            )}
            {data?.isPartial === true && (
              <p className="px-2 pb-1 text-sm text-muted-foreground">
                Some may be missing, as {forge.name} didn’t search everything.
              </p>
            )}
            {items.map((item) => (
              <FoundRow key={`${item.ref.repository} ${item.ref.number}`} item={item} on={threadsOn(item.ref)} />
            ))}
          </div>
        );
      })}
    </section>
  );
}

/** Those that the list above has already are not there again. */
function countOf({ total, items }: HostFound, shown: ReadonlyArray<FoundItem>): string {
  if (shown.length === 0) {
    return items.length === 0 ? "No results" : "Nothing more";
  }
  return total === items.length
    ? `${shown.length} ${shown.length < items.length ? "more" : "found"}`
    : `The ${items.length} updated last${total === null ? "" : `, of ${total}`}`;
}

interface HeadProps {
  readonly mark: ReactNode;
  readonly name: string;
  readonly says: ReactNode;
  readonly children: ReactNode;
}

const Head = ({ mark, name, says, children }: HeadProps) => (
  <div className="flex min-h-10 flex-wrap items-center gap-2 px-2 py-1.5">
    <h2 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
      {mark}
      <span className="truncate">{name}</span>
      <span className="shrink-0 font-normal text-faint-foreground">{says}</span>
    </h2>
    {children}
  </div>
);

interface FoundRowProps {
  readonly item: FoundItem;
  readonly on: ReturnType<ReturnType<typeof useThreadsOn>>;
}

const FoundRow = ({ item: { ref, state, status, title, author, updatedAt }, on }: FoundRowProps) => (
  <MyRow
    of={ref satisfies ItemRef}
    look={lookOf(ref, state, status)}
    title={title}
    isPressing={false}
    detail={author?.login}
    standing={{ says: stateWord(ref, state, status), tone: "plain" }}
    updatedAt={updatedAt}
    hasRoom={on.threads.length > 0}
    {...on}
  />
);
