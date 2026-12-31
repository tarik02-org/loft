import { PanelArea } from "@loft/domain/Panels";
import type { TabKind } from "@loft/plugin/client/Tab";

// Where a tab opens. One rule for all kinds of tabs, after the editor groups of VS Code: `docs/internals/interface.md`
// tells it to people. It knows nothing of the library that draws the tabs, nor of pixels: `room.ts` has those.

export type Area = TabKind["area"];

/** Threads, and the tab that a new one is written in. */
export const CONVERSATION = "conversation";
export const TERMINAL = "terminal";

/**
 * How something was asked for.
 * - `look`: by a plain press.
 * - `keep`: to stay, as by pressing it twice.
 * - `side`: beside what is there.
 * - `behind`: for later. What the person looks at stays in front.
 */
export type Press = "look" | "keep" | "side" | "behind";

/**
 * How an agent opens something.
 * - `offer`: nothing that the person sees changes, but for a mark.
 * - `show`: before the others of its group, but not of the one that the person is in.
 */
export type Offer = "offer" | "show";

interface PlacedTab {
  readonly id: string;
  readonly kind: TabKind;
}

export interface Group {
  readonly id: string;
  readonly area: Area;
  /** Whether it is in the grid, and does not float over it. */
  readonly isDocked: boolean;
  readonly tabs: ReadonlyArray<PlacedTab>;
}

export interface Arrangement {
  /** From left to right, and down. */
  readonly groups: ReadonlyArray<Group>;
  /** IDs of groups, the one that the person was in last before the others. */
  readonly recent: ReadonlyArray<string>;
  /** The groups that the person has moved a kind of tab to, by the kind's name. */
  readonly homes: Readonly<Record<string, string>>;
  /** Tabs that are only looked at: the next one takes the place of such a one. */
  readonly previews: ReadonlySet<string>;
}

export interface Wanted extends PlacedTab {
  readonly press: Press | Offer;
  /** The group whose "+" it was asked from. */
  readonly from?: string | undefined;
}

type Direction = "left" | "right" | "above" | "below";

/** A tab in a group that is there, or a group of its own: beside another one, or at an edge of the whole screen. */
export type At =
  | { readonly group: string; readonly index: number }
  | { readonly group?: undefined; readonly beside: string | undefined; readonly direction: Direction };

export interface Place {
  /** Nothing if it stays where it is. */
  readonly at: At | undefined;
  /** The tab that gives way to it. */
  readonly instead: string | undefined;
  readonly isPreview: boolean;
  /** Whether it comes to the front, and the person into it. */
  readonly isInFront: boolean;
  /** Whether it comes to the front of its group, while the person stays where they are. */
  readonly isShown: boolean;
  /** Whether it is marked until somebody has looked at it, if it is not in sight. */
  readonly isMarked: boolean;
}

/**
 * What a group is for: that of all its tabs. One with tabs of several areas stays what it was, as the person has put
 * them together, or an agent's tab waits there. The side stays the side also when only what was opened there with "+" is
 * left, but for conversations: others would open beside them.
 */
export function areaOf(tabs: ReadonlyArray<Pick<TabKind, "name" | "area">>, before: Area | undefined): Area {
  if (before !== undefined && before !== "main" && !tabs.some(({ name }) => name === CONVERSATION)) {
    return before;
  }
  const areas = tabs.map(({ area }) => area);
  const [first = "side"] = areas;
  return areas.every((area) => area === first) ? first : (before ?? (areas.includes("main") ? "main" : first));
}

const byRecency = ({ groups, recent }: Arrangement): ReadonlyArray<Group> => {
  const rankOf = ({ id }: Group) => (recent.includes(id) ? recent.indexOf(id) : recent.length);
  return groups.toSorted((one, other) => rankOf(one) - rankOf(other));
};

/** The group that a kind opens in; nothing if one has to be made. */
function groupFor(arrangement: Arrangement, kind: TabKind, from?: string): Group | undefined {
  const groups = byRecency(arrangement);
  const asked = groups.find(({ id }) => id === from);
  if (asked !== undefined) {
    return asked;
  }
  // Who moves one thread beside another wants to see both, and not that all others open there.
  const home = kind.name === CONVERSATION ? undefined : groups.find(({ id }) => id === arrangement.homes[kind.name]);
  if (home !== undefined) {
    return home;
  }
  const own = groups.filter(({ isDocked, area }) => isDocked && area === kind.area);
  return own.find(({ tabs }) => tabs.some((tab) => tab.kind.name === kind.name)) ?? own[0];
}

/** Where a group for an area is made. */
export function newGroup(arrangement: Arrangement, area: Area): At {
  const groups = byRecency(arrangement).filter(({ isDocked }) => isDocked);
  switch (area) {
    case "side":
      return { beside: undefined, direction: "right" };
    case "bottom": {
      const above = groups.find((group) => group.area === "main") ?? groups[0];
      return { beside: above?.id, direction: "below" };
    }
    case "main": {
      const below = groups.find((group) => group.area === "bottom");
      return below === undefined ? { beside: undefined, direction: "left" } : { beside: below.id, direction: "above" };
    }
  }
}

/** Where a tab goes that is asked for. */
export function placeOf(arrangement: Arrangement, { id, kind, press, from }: Wanted): Place {
  const { groups, previews, recent } = arrangement;
  const own = groupFor(arrangement, kind, from);
  const now = groups.find(({ tabs }) => tabs.some((tab) => tab.id === id));
  const isOffered = press === "offer" || press === "show";
  const isInFront = press !== "behind" && !isOffered;
  const isShownIn = (group: string | undefined) => press === "show" && (group === undefined || group !== recent[0]);
  const isPreview =
    now === undefined ? press === "look" && kind.isLookedAt : previews.has(id) && press !== "keep" && press !== "side";
  // One that is beside already stays there, and one that is alone has nothing to be beside.
  const isMoved = press === "side" && now !== undefined && now.tabs.length > 1 && (own === undefined || own === now);
  // Who presses "+" has said where they want it. A conversation or a terminal goes on where it is.
  const isBrought = from !== undefined && own?.id === from && ![CONVERSATION, TERMINAL].includes(kind.name);
  if (now !== undefined && !isMoved && (now === own || !isBrought)) {
    return {
      at: undefined,
      instead: undefined,
      isPreview,
      isInFront,
      isShown: isShownIn(now.id),
      isMarked: isOffered,
    };
  }
  const into = (group: Group): Place => {
    const { tabs } = group;
    const instead = isPreview ? tabs.find((tab) => previews.has(tab.id)) : undefined;
    const alike = tabs.findLastIndex((tab) => tab.kind.name === kind.name);
    return {
      at: {
        group: group.id,
        index: instead === undefined ? (alike < 0 ? tabs.length : alike + 1) : tabs.indexOf(instead),
      },
      instead: instead?.id,
      isPreview,
      isInFront,
      isShown: isShownIn(group.id),
      isMarked: isOffered,
    };
  };
  const made = (at: At): Place => ({
    at,
    instead: undefined,
    isPreview,
    isInFront,
    isShown: isShownIn(undefined),
    isMarked: isOffered,
  });
  if (press === "side" && own !== undefined) {
    const other = byRecency(arrangement).find(
      (group) => group.isDocked && group.area === own.area && group.id !== own.id,
    );
    return other === undefined ? made({ beside: own.id, direction: "right" }) : into(other);
  }
  if (own !== undefined) {
    return into(own);
  }
  // A new group would take room from what the person looks at, so an agent's tab waits beside the conversation, unless
  // the person wants to see it.
  const first = byRecency(arrangement).find(({ isDocked }) => isDocked);
  const waiting = groups.find(({ area, isDocked }) => isDocked && area === "main") ?? first;
  return press === "offer" && waiting !== undefined ? into(waiting) : made(newGroup(arrangement, kind.area));
}

/** A tab that is maximized: it is shown over all others. */
export interface Cover extends Pick<PlacedTab, "id"> {
  readonly group: string;
  /** The name of its kind. */
  readonly kind: string;
  /** The one that was maximized before it, and is again when the person goes back there. */
  readonly under?: Cover | undefined;
}

/**
 * What is maximized once the person has gone to another tab. From one to the next of its kind in the same strip it goes
 * on. `isMaximizing` is for one that comes up over all others by itself. Whatever else they go to is shown in its place,
 * with all that is beside it.
 */
export function coverAfter(cover: Cover | undefined, to: Cover, isMaximizing: boolean): Cover | undefined {
  for (let one = cover; one !== undefined; one = one.under) {
    if (one.id === to.id) {
      return one;
    }
  }
  return cover?.group === to.group && cover.kind === to.kind
    ? { ...to, under: cover.under }
    : isMaximizing
      ? { ...to, under: cover }
      : undefined;
}

interface Tidied {
  /** The group that they come together in; nothing if one has to be made. */
  readonly group: string | undefined;
  readonly tabs: ReadonlyArray<string>;
}

/** All tabs in one group for each area, in the order that they were in. */
export function tidied(arrangement: Arrangement): ReadonlyArray<Tidied & { readonly area: Area }> {
  const groups = byRecency(arrangement);
  const tabs = arrangement.groups.flatMap((group) => group.tabs);
  return PanelArea.literals.flatMap((area) => {
    const own = tabs.filter(({ kind }) => kind.area === area).map(({ id }) => id);
    return own.length === 0
      ? []
      : [{ area, group: groups.find((group) => group.isDocked && group.area === area)?.id, tabs: own }];
  });
}
