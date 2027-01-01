import type { Project } from "@loft/domain/Project";
import { usePresets, useProjects, useSettings, useZones } from "@loft/client/queries/lists";
import { useSettingsOf } from "@loft/client/queries/settings";
import type { Holder } from "@loft/client/queries/settings";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { Preset } from "@loft/domain/Preset";
import { layersOf } from "@loft/domain/Settings";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { ChangedContext, useIsSearched } from "@loft/ui/settingsSearch";
import { useNavigate } from "@tanstack/react-router";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";

/** The zone whose settings are shown, by its ID; none for those that hold everywhere. */
export const PlaceContext = createContext<string | undefined>(undefined);

/** Set only in project settings, which share pages with zones and Everywhere. */
export const ProjectPlace = createContext<Project | undefined>(undefined);

/** The zone that is called so in the address, if there still is one. */
export function useChosenPlace(id: string | undefined) {
  const zone = useZones().find((one) => one.id === id);
  return zone && { kind: "zone" as const, ...zone };
}

export const PresetPlace = createContext<Preset | undefined>(undefined);

export const presetPlace = (id: string) => `preset:${id}`;

export function useChosenPreset(place: string | undefined) {
  return usePresets().find(({ id }) => presetPlace(id) === place);
}

const EVERYWHERE: Holder = { kind: "global", id: null };

/** What the place says that the settings are shown for, and what it gets where it says nothing. */
export function usePlaceSettings() {
  const preset = useContext(PresetPlace);
  const global = useSettings();
  const presets = usePresets();
  const project = useContext(ProjectPlace);
  const projects = useProjects();
  const chosen = useContext(PlaceContext);
  const zone = useChosenPlace(project?.zoneId ?? chosen);
  const place =
    preset !== undefined
      ? { kind: "preset" as const, ...preset }
      : project === undefined
        ? zone
        : { kind: "project" as const, ...project };

  // Include this place for its attachments but leave out its own values.
  const layers =
    preset !== undefined
      ? []
      : layersOf(
          place === undefined ? {} : global,
          zone !== undefined && project === undefined ? { ...zone, settings: {} } : zone,
          project === undefined ? [] : [...lineTo(byId(projects), project.parentId), { ...project, settings: {} }],
          presets,
        );
  const { shown, kept, inherited, change, changed, problem } = useSettingsOf(
    place ?? EVERYWHERE,
    place?.settings ?? global,
    layers,
  );
  return {
    kind: place?.kind ?? EVERYWHERE.kind,
    zoneId: zone?.id,
    settings: shown,
    /** What the server has of them: `settings` are shown before that. */
    kept,
    inherited,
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
  const isSearched = useIsSearched();
  const preset = useContext(PresetPlace);
  const changed = useContext(ChangedContext);
  const project = useContext(ProjectPlace);
  if (preset !== undefined || changed) {
    return null;
  }
  const isWhole = project === undefined && (place === undefined || isSearched);
  return !isWhole && !andZones ? null : (
    <div data-only-everywhere={isWhole ? "" : undefined} className="contents">
      {children}
    </div>
  );
}
