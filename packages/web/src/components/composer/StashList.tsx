import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { besideWords, searchedIn } from "@loft/client/drafts/stash";
import { firstWords } from "@loft/client/message/firstWords";
import { Button } from "@loft/ui/button";
import { ComposerControl } from "@loft/ui/ComposerControl";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { Sheet } from "@loft/ui/Sheet";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { SearchField, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import * as SearchWords from "@loft/utils/SearchWords";
import { BookmarkIcon, CopyIcon, XIcon } from "lucide-react";
import { useState } from "react";
import type { KeyboardEvent } from "react";

import type { Entry, useStash } from "@loft/client/drafts/useStash";

interface StashProps {
  readonly stash: ReturnType<typeof useStash>;
}

/** That there is something in the stash, and what. Without anything there it is not there, nor on a phone: the menu says it. */
export function StashButton({ stash }: StashProps) {
  const { entries, isOpen, setIsOpen } = stash;
  const { labelOf } = useShortcuts();
  const isPhone = useIsPhone();
  if (isPhone) {
    return (
      <Sheet open={isOpen} label="Stash" onOpenChange={setIsOpen}>
        <Entries stash={stash} />
      </Sheet>
    );
  }
  if (entries.length === 0) {
    return null;
  }
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger
        render={
          <ComposerControl
            aria-label={`Stash, ${entries.length}`}
            title={withKeys("Stash", labelOf("message.stash"))}
            // Beside an open sidebar on a phone there is no room for it. The list still opens from the menu, at its place.
            className="gap-1 px-1.5 tabular-nums @max-[10rem]/composer:w-0 @max-[10rem]/composer:min-w-0 @max-[10rem]/composer:overflow-hidden @max-[10rem]/composer:px-0"
          />
        }
      >
        <BookmarkIcon className="mx-0!" />
        {entries.length}
      </PopoverTrigger>
      <PopoverPopup padding="none" align="start" side="top" className="w-104 max-w-[calc(100vw-2rem)]">
        <Entries stash={stash} />
      </PopoverPopup>
    </Popover>
  );
}

const ROW =
  "group/entry flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none data-highlighted:bg-accent";

function Entries({ stash: { entries, setIsOpen, take, remove, staying } }: StashProps) {
  const now = useNow();
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState<string>();
  const words = SearchWords.of(query);
  const found = entries.filter(({ content }) => SearchWords.areIn(searchedIn(content), words));
  const at = found.find(({ id }) => id === highlighted) ?? found[0];
  const removeOne = (entry: Entry) => {
    remove(entry);
    if (entries.length === 1) {
      setIsOpen(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.ctrlKey && !event.metaKey) {
      return;
    }
    if (event.code === "KeyS") {
      event.preventDefault();
      setIsOpen(false);
    } else if (at !== undefined && (event.key === "Enter" || event.key === "Backspace")) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter") {
        take(at, true);
      } else {
        removeOne(at);
      }
    }
  };
  return (
    // Before the field has them, for which they are keys like others.
    <div className="flex max-h-96 min-h-0 flex-col" onKeyDownCapture={onKeyDown}>
      <SearchList items={found.map(({ id }) => id)} words={query} onWords={setQuery} onHighlighted={setHighlighted}>
        <SearchField
          autoFocus
          aria-label="Search the stash"
          placeholder="Search the stash"
          className="h-9 w-full shrink-0 border-b bg-transparent px-3 text-sm outline-none placeholder:text-placeholder"
        />
        <SearchRows aria-label="Stash" className="min-h-0 flex-1 overflow-y-auto p-1">
          {found.map((entry) => {
            const { message, from } = entry.content;
            const stays = staying(entry);
            const beside = besideWords(message);
            return (
              <SearchRow
                key={entry.id}
                value={entry.id}
                className={ROW}
                onClick={() => {
                  take(entry);
                }}
              >
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="line-clamp-2 wrap-anywhere">{firstWords(message)}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[from, Elapsed.since(entry.since, now), ...(beside === "" ? [] : [beside])].join(" · ")}
                  </span>
                  {stays !== "" && <span className="text-xs text-warning-foreground">Stays here: {stays}</span>}
                </span>
                <span className="flex shrink-0 opacity-0 group-hover/entry:opacity-100 group-data-highlighted/entry:opacity-100 pointer-coarse:opacity-100">
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    tabIndex={-1}
                    aria-label={`Use a copy of ${firstWords(message)}`}
                    title="Use a copy"
                    onClick={(event) => {
                      event.stopPropagation();
                      take(entry, true);
                    }}
                  >
                    <CopyIcon />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    tabIndex={-1}
                    aria-label={`Remove ${firstWords(message)}`}
                    title="Remove"
                    onClick={(event) => {
                      event.stopPropagation();
                      removeOne(entry);
                    }}
                  >
                    <XIcon />
                  </Button>
                </span>
              </SearchRow>
            );
          })}
          {found.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results</p>}
        </SearchRows>
      </SearchList>
    </div>
  );
}
