import { useSettings, useZones } from "@loft/client/queries/lists";
import { useSettingsOf } from "@loft/client/queries/settings";
import type { Holder } from "@loft/client/queries/settings";
import { layersOf, resolve } from "@loft/domain/Settings";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { SearchedContext, useIsSearched } from "@loft/ui/settingsSearch";
import { useNavigate } from "@tanstack/react-router";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";

/** The zone whose settings are shown, by its ID; none for those that hold everywhere. */
export const PlaceContext = createContext<string | undefined>(undefined);

/** The zone that is called so in the address, if there still is one. */
export function useChosenPlace(id: string | undefined) {
  const zone = useZones().find((one) => one.id === id);
  return zone && { kind: "zone" as const, ...zone };
}

const NOTHING_ABOVE = resolve([]);
const EVERYWHERE: Holder = { kind: "global", id: null };

/** What the place says that the settings are shown for, and what it gets where it says nothing. */
export function usePlaceSettings() {
  const global = useSettings();
  const place = useChosenPlace(useContext(PlaceContext));
  const kept = place?.settings ?? global;
  const { shown, change, changed, problem } = useSettingsOf(place ?? EVERYWHERE, kept);
  return {
    kind: place?.kind ?? EVERYWHERE.kind,
    zoneId: place?.id,
    settings: shown,
    /** What the server has of them: `settings` are shown before that. */
    kept,
    inherited: place === undefined ? NOTHING_ABOVE : resolve(layersOf(global, { ...place, settings: {} }, [])),
    change,
    changed,
    problem,
  };
}

/** Says on the page of a zone what it does not show, as that is the same in all of them, and leads to it. */
export function SameInAllZones({ what }: { readonly what: string }) {
  const place = useChosenPlace(useContext(PlaceContext));
  const isSearched = useIsSearched();
  const navigate = useNavigate();
  return place === undefined || isSearched ? null : (
    <SettingsSection id={null} title={what}>
      <SettingsRow
        id={null}
        title={what}
        description="Same in all zones"
        onOpen={() => {
          void navigate({
            to: ".",
            search: (search) => ({ ...search, row: undefined, place: undefined }),
            // As with the choice in the head.
            replace: true,
          });
        }}
      />
    </SettingsSection>
  );
}

interface OnlyEverywhereProps {
  /** Whether zones show it too, as it lists what can be used there. */
  readonly andZones?: boolean;
  readonly children: ReactNode;
}

/** Of a page that is about a place: what is the same in all of them. A search finds it in each. */
export function OnlyEverywhere({ andZones = false, children }: OnlyEverywhereProps) {
  const place = useChosenPlace(useContext(PlaceContext));
  const isSearched = useContext(SearchedContext) !== undefined;
  const isWhole = place === undefined || isSearched;
  return !isWhole && !andZones ? null : (
    <div data-only-everywhere={isWhole ? "" : undefined} className="contents">
      {children}
    </div>
  );
}
