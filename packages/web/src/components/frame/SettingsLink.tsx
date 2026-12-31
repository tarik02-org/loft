import type { ProjectId } from "@loft/domain/Project";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { Tip } from "@loft/ui/Tip";
import { Link, useNavigate } from "@tanstack/react-router";
import { createContext, useContext } from "react";
import type { MouseEventHandler, ReactNode } from "react";

import { useIsPhone } from "@loft/ui/useIsPhone";
import { useShownZoneId } from "@loft/client/finding/shownZone";

/** The list of pages, for who comes to none in particular. Where there is room, it is General. */
export const ALL_SETTINGS = "all";
type Section = SettingsPageId | typeof ALL_SETTINGS;

interface SettingsLinkProps {
  readonly section: Section;
  readonly projectId?: ProjectId | undefined;
  /** The key of what to show on that page. */
  readonly row?: string | undefined;
  /** The zone whose settings to show, by its ID. */
  readonly place?: string | undefined;
  readonly className?: string;
  readonly title?: string;
  /** Given in the settings themselves: whether it is the page that is shown. */
  readonly current?: boolean;
  readonly draggable?: boolean;
  readonly onClick?: MouseEventHandler<HTMLAnchorElement> | undefined;
  readonly children: ReactNode;
}

/** In place of the ID of a zone, for what holds everywhere. */
export const EVERYWHERE = "everywhere";

/**
 * What the address says for a page of the settings, without what it said of a sign-in. `place` is the zone
 * whose settings are shown. Without it that stays as one goes through the pages; a row alone is of what holds everywhere.
 */
export const toSettings = (settings: Section | undefined, row?: string, place?: string) => ({
  settings,
  projectSettings: undefined,
  projectPage: undefined,
  row,
  ...(place === undefined && settings !== undefined && row === undefined
    ? {}
    : { place: place === EVERYWHERE ? undefined : place }),
  mcp: undefined,
  signIn: undefined,
  signedIn: undefined,
  connection: undefined,
});

export const toProjectSettings = (projectSettings: ProjectId, projectPage?: Section, row?: string) => ({
  ...toSettings(undefined),
  projectSettings,
  projectPage,
  row,
});

export function useOpenProjectSettings() {
  const navigate = useNavigate();
  return (id: ProjectId, section?: Section, row?: string) =>
    navigate({ to: ".", search: (search) => ({ ...search, ...toProjectSettings(id, section, row) }) });
}

/** Who opens the settings sees those of the zone that the window shows, unless they come for something else. */
function usePlaceAtFirst() {
  const shown = useShownZoneId();
  return (now: { readonly settings?: string | undefined }, row: string | undefined, place: string | undefined) =>
    place ?? (now.settings === undefined && row === undefined ? shown : undefined);
}

/** Told in the settings when somebody goes to a page of them, also to the one that is behind what was found. */
export const LeavingContext = createContext<() => void>(() => undefined);

/** As `SettingsLink`, for what is no link. */
export function useOpenSettings() {
  const navigate = useNavigate();
  const leave = useContext(LeavingContext);
  const placeAtFirst = usePlaceAtFirst();
  return (section: Section, row?: string, place?: string) => {
    leave();
    void navigate({
      to: ".",
      search: (search) => ({ ...search, ...toSettings(section, row, placeAtFirst(search, row, place)) }),
    });
  };
}

/** Opens settings over the page there is. What is a page of the app by now is found by `movedTo.ts`. */
export function SettingsLink({
  section,
  projectId,
  row,
  place,
  current,
  title,
  onClick,
  children,
  ...props
}: SettingsLinkProps) {
  const leave = useContext(LeavingContext);
  const isPhone = useIsPhone();
  const placeAtFirst = usePlaceAtFirst();
  return (
    <Tip says={title} side="right">
      <Link
        to="."
        search={(search) => ({
          ...search,
          ...(projectId === undefined
            ? toSettings(section, row, placeAtFirst(search, row, place))
            : toProjectSettings(projectId, section, row)),
        })}
        // Going through sections is not going through pages, but for a phone, where each is a screen.
        replace={current !== undefined && !isPhone}
        activeOptions={{ exact: true, includeSearch: true }}
        aria-current={current === true ? "page" : undefined}
        onClick={(event) => {
          leave();
          onClick?.(event);
        }}
        {...props}
      >
        {children}
      </Link>
    </Tip>
  );
}
