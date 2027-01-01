import { useZones } from "@loft/client/queries/lists";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { ChangedContext, SearchedContext } from "@loft/ui/settingsSearch";
import * as SearchWords from "@loft/utils/SearchWords";
import { cn } from "@loft/ui/utils";
import { ChevronRightIcon } from "lucide-react";
import { useContext, useMemo } from "react";

import { PageParts } from "#/components/frame/PageParts.tsx";
import { AddTo, Connecting, PageConnections } from "#/components/connections/AddTo.tsx";
import {
  PlaceContext,
  PresetPlace,
  ProjectPlace,
  StoredSettings,
  useChosenPlace,
} from "#/components/settings/place.tsx";
import { hasPlaces, isByPlace } from "#/components/settings/pages.ts";
import type { Page } from "#/components/settings/pages.ts";

interface FoundHeadProps {
  readonly page: Page;
  /** Whose settings it shows, where that is not everywhere. */
  readonly of: string | undefined;
  readonly onGo: () => void;
}

/** Over what was found on a page. */
function FoundHead({ page: { icon: Icon, title }, of, onGo }: FoundHeadProps) {
  const selection = useContext(PageConnections);
  return (
    <div className="flex min-h-7 items-center justify-between gap-2 border-b pb-1.5">
      <h2 data-find="" className="min-w-0 text-sm font-medium text-muted-foreground">
        <button
          type="button"
          className="flex cursor-pointer items-center gap-2 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onGo}
        >
          <Icon className="size-4 shrink-0" />
          {title}
          {of !== undefined && <span className="font-normal">· {of}</span>}
          <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />
        </button>
      </h2>
      {selection !== undefined && <AddTo {...selection} />}
    </div>
  );
}

interface SettingsPagesProps {
  readonly isProject?: boolean;
  /** The one that is shown, or all while somebody searches. */
  readonly pages: ReadonlyArray<Page>;
  /** The zone ID or preset key in the address. */
  readonly place: string | undefined;
  /** What they are looked through for; empty without a search. */
  readonly words: ReadonlyArray<string>;
  readonly onGo: (page: SettingsPageId) => void;
}

/** Pages as they are, or what was found on each. */
export function SettingsPages({ pages, place, words, onGo, isProject = false }: SettingsPagesProps) {
  const onlyChanged = useContext(ChangedContext);
  const isSearching = onlyChanged || words.length > 0;
  const zone = useChosenPlace(place);
  const preset = useContext(PresetPlace);
  const project = useContext(ProjectPlace);
  const called = onlyChanged ? undefined : zone?.name;
  const zones = useZones();
  const searched = useMemo(
    () => (isSearching ? { words, around: "", isWhole: false } : undefined),
    [isSearching, words],
  );
  return (
    <StoredSettings value={preset?.settings ?? project?.settings ?? zone?.settings ?? {}}>
      <PlaceContext value={place}>
        {pages.map((page) => {
          const body = (
            <SearchedContext
              value={
                onlyChanged ? { words, around: page.title, isWhole: SearchWords.areIn(page.title, words) } : searched
              }
            >
              {isSearching && (
                <FoundHead
                  page={page}
                  of={isByPlace(page) ? called : undefined}
                  onGo={() => {
                    onGo(page.name);
                  }}
                />
              )}
              <PageParts page={page} onGo={isProject ? onGo : undefined} />
            </SearchedContext>
          );
          return (
            <div
              // The page that somebody was on stays as it is while they search.
              // That of another place is another one, or its fields would go on with what was written for the first.
              key={hasPlaces(page, zones.length) ? `${page.name} ${place ?? ""}` : page.name}
              data-page={page.name}
              className={cn(
                "group/page flex scroll-mt-5 flex-col",
                isSearching
                  ? // One letter finds most of all there is, and the browser need not lay out what is out of sight.
                    "gap-4 [contain-intrinsic-size:auto_30rem] [content-visibility:auto] not-has-[[data-found]]:hidden"
                  : "grow gap-8",
              )}
            >
              {page.services === undefined ? (
                body
              ) : (
                <Connecting services={page.services} inspect={page.under === undefined ? "all" : undefined}>
                  {(selection) => <PageConnections value={selection}>{body}</PageConnections>}
                </Connecting>
              )}
            </div>
          );
        })}
      </PlaceContext>
    </StoredSettings>
  );
}
