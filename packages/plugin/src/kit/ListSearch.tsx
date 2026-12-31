import { Button } from "@loft/ui/button";
import { Keys } from "@loft/ui/kbd";
import { SelectSeveral } from "@loft/ui/select";
import { STEP } from "@loft/ui/stepAlong";
import { ListFilterIcon, SearchIcon, XIcon } from "lucide-react";
import { useRef } from "react";
import type { ReactNode } from "react";

import { useOffers } from "../client/Command.ts";
import type { FacetGroup } from "../client/facets.ts";

interface ListSearchProps {
  /** "pull requests" */
  readonly what: string;
  readonly words: string;
  readonly onWords: (words: string) => void;
  /** Goes on where the list ends. */
  readonly onEnter?: (() => void) | undefined;
  readonly groups: ReadonlyArray<FacetGroup>;
  readonly chosen: ReadonlyArray<string>;
  readonly onChoose: (chosen: ReadonlyArray<string>) => void;
  /** What stands beside the filters, as it is chosen most. */
  readonly children?: ReactNode;
  /** At the end of the line. */
  readonly end?: ReactNode;
}

/** What makes a long list shorter: words, and all else that is known of what is in it. */
export function ListSearch({
  what,
  words,
  onWords,
  onEnter,
  groups,
  chosen,
  onChoose,
  children,
  end,
}: ListSearchProps) {
  const offered = groups.filter(({ options }) => options.length > 1);
  const chips = groups.flatMap(({ heading, options }) =>
    options.filter(([id]) => chosen.includes(id)).map(([id, name]) => ({ id, heading, name })),
  );
  return (
    <div className="grid gap-2 px-2 pb-1">
      <Words what={what} words={words} onWords={onWords} onEnter={onEnter} />
      <div className="flex flex-wrap items-center gap-2 sm:items-start">
        {children}
        {offered.length > 0 && (
          <SelectSeveral
            aria-label="Filter"
            none="No filters"
            countOf={String}
            says={
              <>
                <ListFilterIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
                Filter
              </>
            }
            value={chosen}
            options={offered}
            onChange={onChoose}
          />
        )}
        {chips.length > 0 && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:order-last max-sm:basis-full sm:min-w-40 sm:flex-1 sm:basis-0">
            {chips.map(({ id, heading, name }) => (
              <button
                key={id}
                type="button"
                aria-label={`Remove filter ${heading}: ${name}`}
                className="inline-flex h-7.5 max-w-full cursor-pointer items-center gap-1.5 rounded-lg bg-foreground/[0.07] px-2.5 text-sm outline-none hover:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring max-sm:h-8.5"
                onClick={() => {
                  onChoose(chosen.filter((one) => one !== id));
                }}
              >
                <span className="truncate">
                  <span className="text-muted-foreground">{heading}:</span> {name}
                </span>
                <XIcon aria-hidden className="size-3 shrink-0 text-icon-muted" />
              </button>
            ))}
            {chips.length > 1 && (
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() => {
                  onChoose([]);
                }}
              >
                Clear all
              </Button>
            )}
          </div>
        )}
        {end}
      </div>
    </div>
  );
}

function Words({ what, words, onWords, onEnter }: Pick<ListSearchProps, "what" | "words" | "onWords" | "onEnter">) {
  const field = useRef<HTMLInputElement>(null);
  useOffers({
    "list.search": () => {
      field.current?.focus();
      field.current?.select();
    },
  });
  return (
    <label
      {...STEP}
      className="flex h-9 min-w-0 cursor-text items-center gap-2 rounded-lg border border-input bg-background px-2.5 text-sm shadow-xs/5 ring-ring/24 has-focus-visible:border-ring has-focus-visible:ring-[3px] max-md:h-11 max-md:text-base dark:bg-input/32"
    >
      <SearchIcon aria-hidden className="size-4 shrink-0 text-faint-foreground" />
      <input
        ref={field}
        type="text"
        aria-label={`Search ${what}`}
        placeholder={`Search ${what}`}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-placeholder"
        value={words}
        onChange={({ currentTarget }) => {
          onWords(currentTarget.value);
        }}
        onKeyDown={({ key, nativeEvent }) => {
          if (key === "Enter" && !nativeEvent.isComposing) {
            onEnter?.();
          }
        }}
      />
      {words === "" ? (
        <Keys className="max-md:hidden" keys={["/"]} />
      ) : (
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-label="Clear search"
          onClick={() => {
            onWords("");
            field.current?.focus();
          }}
        >
          <XIcon className="size-3" />
        </Button>
      )}
    </label>
  );
}
