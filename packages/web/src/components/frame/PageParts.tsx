import { useIsAway } from "@loft/plugin/client/known";
import { PartBoundary } from "@loft/ui/Boundary";
import { NothingComesContext } from "@loft/ui/Outline";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { SettingsRow } from "@loft/ui/settingsLayout";
import { ONLY_FOUND, PageAroundContext, SearchedContext } from "@loft/ui/settingsSearch";
import { ShownMark } from "@loft/ui/ShownThing";
import { cn } from "@loft/ui/utils";
import * as Listed from "@loft/utils/Listed";
import { memo, Suspense, useContext, useMemo } from "react";

import { NOTHING_HERE, NothingComes } from "#/components/frame/Away.tsx";
import { partKey } from "#/components/frame/page.ts";
import { OnlyEverywhere, SameInAllZones } from "#/components/settings/place.tsx";
import type { Page, PagePart } from "#/components/settings/pages.ts";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";

interface PartProps {
  readonly part: PagePart;
  /** Whether others stand beside it. */
  readonly isPart: boolean;
  /** What its page is called. */
  readonly of: string;
  readonly onGo?: ((page: Page["name"]) => void) | undefined;
}

/** Not drawn anew for each letter of a search: what is in it asks for that itself. */
const Part = memo(function Part({ part: { name, plugin, page }, isPart, of, onGo }: PartProps) {
  const { title, words = "", body: Body } = page;
  const around = useMemo(() => ({ words: `${title} ${words}`, isPart }), [title, words, isPart]);
  const openSettings = useOpenSettings();
  const isSearched = useContext(SearchedContext) !== undefined;
  // The app knows it by now. What finds out by itself waits some seconds first, on each page anew.
  const isAway = useIsAway();
  return (
    <div
      data-setting={isPart ? partKey(name) : undefined}
      className={cn(
        "group/part relative flex flex-col gap-8 rounded-xl has-[[data-list-actions]]:grow",
        isSearched
          ? "gap-5 not-has-[[data-found]]:hidden"
          : // One may have nothing to say yet, or another one takes the whole page for a while.
            "has-[>[data-part-body]:empty]:hidden has-[>[data-part-body]>[data-nothing-here]:only-child]:hidden group-has-[[data-alone]]/page:not-has-[[data-alone]]:hidden",
      )}
    >
      {isPart && <ShownMark id={partKey(name)} />}
      <div data-part-body="" className={cn("contents", isSearched && ONLY_FOUND)}>
        <PageAroundContext value={around}>
          <NothingComesContext value={isAway ? NOTHING_HERE : undefined}>
            <Suspense fallback={isSearched ? null : <SettingsOutline />}>
              <PartBoundary
                plugin={plugin}
                says={
                  plugin === undefined ? `Something went wrong in “${title}”` : `The plugin ${plugin} stopped working`
                }
              >
                <Body />
              </PartBoundary>
            </Suspense>
          </NothingComesContext>
        </PageAroundContext>
      </div>
      {isSearched && (
        // Found by what it is called, and by nothing that is on it.
        <div
          data-by-name=""
          className="rounded-xl border border-border/60 bg-card shadow-xs/5 not-has-[[data-found]]:hidden group-has-[[data-part-body]_[data-found]]/part:hidden"
        >
          <SettingsRow
            id={null}
            title={title}
            // What the page is called leads to each part of it.
            words={`${words} ${of}`}
            onOpen={() => {
              if (onGo === undefined) {
                openSettings(name);
              } else {
                onGo(name);
              }
            }}
          />
        </div>
      )}
    </div>
  );
});

/** All that is on a page, one below the other. */
export function PageParts({
  page: { name, title, parts },
  onGo,
}: {
  readonly page: Page;
  readonly onGo?: PartProps["onGo"];
}) {
  const isAway = useIsAway();
  const isSearched = useContext(SearchedContext) !== undefined;
  const isOfPlaces = parts.some(({ page }) => page.isByPlace === true || page.isUsedInZones === true);
  const same = parts.filter(({ page }) => isOfPlaces && page.isByPlace !== true && page.isUsedInZones !== true);
  return (
    <>
      {parts.map((part) => {
        const key = `${part.plugin ?? ""} ${part.name}`;
        const drawn = (
          <Part key={key} part={part} isPart={parts.length > 1 && part.name !== name} of={title} onGo={onGo} />
        );
        return isOfPlaces && part.page.isByPlace !== true ? (
          <OnlyEverywhere key={key} andZones={part.page.isUsedInZones === true}>
            {drawn}
          </OnlyEverywhere>
        ) : (
          drawn
        );
      })}
      {same.length > 0 && <SameInAllZones what={Listed.and(same.map(({ page }) => page.title))} />}
      {isAway && !isSearched && <NothingComes />}
    </>
  );
}
