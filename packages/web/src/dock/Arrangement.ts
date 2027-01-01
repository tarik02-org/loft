import { panelsNow } from "@loft/client/queries/settings";
import type { Arranged, Layout } from "@loft/domain/Project";
import type { DockviewApi, DockviewGroupPanel, IDockviewPanel, SerializedDockview } from "dockview-react";

import { fit, hide, ruling } from "#/dock/fitting.ts";
import {
  areaIn,
  asideWith,
  coverOf,
  docked,
  groupsInOrder,
  holdingOf,
  isDocked,
  isHidden,
  kindOfPanel,
  usualKindOf,
} from "#/dock/grid.ts";
import { follows } from "#/dock/following.ts";
import { asideOf } from "@loft/client/tabs/asides";
import type { Aside, AsideState } from "@loft/client/tabs/asides";
import { CONVERSATION } from "@loft/client/tabs/placement";
import { opensAtSide, offer, place, placeAside, placeAt, placeBack, placeInstead, tidyUp } from "#/dock/placing.ts";
import type { NewTab } from "#/dock/placing.ts";
import { enter, makeArranging, withOrWithout, without } from "#/dock/state.ts";
import type { Arranging, State } from "#/dock/state.ts";
import { layoutOf, partsOf } from "@loft/client/tabs/keptLayout";

/** How the side or the bottom does, and so what its button does. */
const stateOf = (dock: Arranging, aside: Aside): AsideState =>
  asideOf(
    docked(dock).map((group) => ({
      area: areaIn(dock, group),
      isInSight: group.api.isVisible,
      isMarked: group.panels.some(({ id }) => dock.state.marked.has(id)),
    })),
    aside,
    dock.state.hidden,
  );

/** The groups at the side or the bottom, the one that the person was in last before the others. */
const groupsAt = (dock: Arranging, aside: Aside) =>
  byRecency(
    dock,
    docked(dock).filter((group) => asideWith(dock, group) === aside),
  );

function byRecency({ state: { recent } }: Arranging, groups: ReadonlyArray<DockviewGroupPanel>) {
  const rankOf = ({ id }: DockviewGroupPanel) => (recent.includes(id) ? recent.indexOf(id) : recent.length);
  return groups.toSorted((one, other) => rankOf(one) - rankOf(other));
}

/**
 * Hides all that is at the side or the bottom, or shows it as it was left; `false` if nothing is there. The person
 * stays where they are, unless that is hidden, or there is room for one only.
 */
function toggleAside(dock: Arranging, aside: Aside): boolean {
  const here = groupsAt(dock, aside);
  switch (stateOf(dock, aside)) {
    case "none":
      return false;
    case "alone":
      return true;
    case "shown": {
      if (dock.api.activeGroup !== undefined && here.includes(dock.api.activeGroup)) {
        const others = docked(dock).filter((group) => !here.includes(group) && !isHidden(dock, group));
        byRecency(dock, others)[0]?.activePanel?.api.setActive();
      }
      hide(dock, aside, true);
      return true;
    }
    case "hidden":
    case "waiting": {
      dock.set({ cover: undefined });
      hide(dock, aside, false);
      if (!here.some((group) => group.api.isVisible)) {
        here[0]?.activePanel?.api.setActive();
      }
      return true;
    }
  }
}

/** Shows a tab over all others, or all as it was before. */
function maximize(dock: Arranging, panel: IDockviewPanel): void {
  const isMaximized = dock.state.cover?.id === panel.id;
  const kind = kindOfPanel(dock, panel);
  dock.set({ restored: withOrWithout(dock.state.restored, kind.name, isMaximized && kind.isMaximized) });
  panel.api.setActive();
  dock.set({ cover: isMaximized ? undefined : coverOf(panel) });
  fit(dock);
  dock.tell();
}

/** Has a tab stay that was only looked at. */
function keep(dock: Arranging, id: string): void {
  if (dock.state.previews.has(id)) {
    dock.set({ previews: without(dock.state.previews, id) });
    dock.tell();
  }
}

/** Shows a kept arrangement. A tab that is open already goes to its place in it, as it is. */
function restore(dock: Arranging, layout: Layout): void {
  const { drawn, kept } = partsOf(layout);
  ruling(dock, () => {
    // SAFETY: only this app writes layouts; whoever calls gives up one that dockview no longer reads.
    dock.api.fromJSON(drawn as unknown as SerializedDockview, { reuseExistingPanels: true });
    const ids = new Set(dock.api.panels.map(({ id }) => id));
    dock.set({
      homes: kept.homes,
      areas: kept.areas,
      last: kept.last,
      previews: new Set(kept.previews.filter((id) => ids.has(id))),
      marked: new Set(kept.marked.filter((id) => ids.has(id))),
      waiting: new Set(kept.waiting.filter((id) => ids.has(id))),
      visited: kept.visited.filter((id) => ids.has(id)),
      hidden: new Set([
        ...(kept.isSideHidden ? (["side"] as const) : []),
        ...(kept.isBottomHidden === true ? (["bottom"] as const) : []),
      ]),
      restored: new Set(kept.restored),
      sizes: kept.sizes ?? undefined,
      holding: Object.fromEntries(dock.api.groups.map((group) => [group.id, holdingOf(group)])),
    });
    if (dock.api.activePanel !== undefined) {
      enter(dock, dock.api.activePanel.group);
      dock.set({ cover: dock.api.activePanel.id === kept.maximized ? coverOf(dock.api.activePanel) : undefined });
    }
  });
}

/** The arrangement as it is kept. */
function layoutNow(dock: Arranging): Arranged {
  const { homes, areas, last, previews, marked, waiting, visited, cover, hidden, restored, sizes } = dock.state;
  return layoutOf(dock.api.toJSON(), {
    homes,
    areas,
    last,
    previews: [...previews],
    marked: [...marked],
    waiting: [...waiting],
    visited,
    maximized: cover?.id ?? null,
    isSideHidden: hidden.has("side"),
    isBottomHidden: hidden.has("bottom"),
    restored: [...restored],
    sizes: sizes ?? null,
  });
}

/** Whether a group has the tab that is maximized, or could have one; nothing where that would change nothing. */
export function maximizedIn({ cover, hasOthers }: State, group: DockviewGroupPanel | undefined): boolean | undefined {
  return group !== undefined && isDocked(group) && hasOthers ? cover?.group === group.id : undefined;
}

export interface TabOutOfSight {
  readonly id: string;
  readonly title: string;
  readonly isMarked: boolean;
}

/** Tabs in groups that are covered, by one that is maximized or as there is no room, but for those that have a button. */
function outOfSight(dock: Arranging): ReadonlyArray<TabOutOfSight> {
  const { marked } = dock.state;
  const hasButton = (group: DockviewGroupPanel) => {
    const aside = asideWith(dock, group);
    return aside !== undefined && ["hidden", "waiting"].includes(stateOf(dock, aside));
  };
  return dock.api.groups
    .filter((group) => !group.api.isVisible && !hasButton(group))
    .flatMap((group) => group.panels.map(({ id, title = "" }) => ({ id, title, isMarked: marked.has(id) })));
}

/** The conversation that the person is in, or was in last: they may be in a terminal or a file beside it. */
function conversationIn({ api, state }: Arranging): IDockviewPanel | undefined {
  const all = api.panels.filter((panel) => usualKindOf(panel.api.component, panel.params).name === CONVERSATION);
  const [last] = [api.activePanel?.id, ...state.visited].flatMap((id) => all.find((panel) => panel.id === id) ?? []);
  return last ?? all.find((panel) => panel.api.isVisible) ?? all[0];
}

/** Tabs that were taken away as one, to be shown again. */
export interface Taken {
  /** In their order. */
  readonly tabs: ReadonlyArray<Pick<IDockviewPanel, "id" | "params">>;
  /** Those of them that were in sight. */
  readonly inFront: ReadonlyArray<string>;
}

/**
 * Arranges the tabs of one dock by the rules of `docs/internals/interface.md`: `placement.ts` and `room.ts` decide,
 * dockview draws.
 */
export function makeArrangement(api: DockviewApi, panels = panelsNow) {
  const dock = makeArranging(api, panels);
  return {
    api,
    /** Tells of everything that is kept and that dockview does not tell of. */
    store: dock.store,
    /** Keeps to the rule from now on, while the person moves tabs and borders. */
    follow: (element: HTMLElement) => follows(dock, element),
    /** To be called when the dock has another size. */
    fit: () => {
      fit(dock);
    },
    setNarrow: (isNarrow: boolean) => {
      dock.set({ isNarrow });
      fit(dock);
    },
    restore: (layout: Layout) => {
      restore(dock, layout);
    },
    /** Shows another one in the place of this, and the person stays where they are if that is in it. */
    rearrange: (layout: Layout) => {
      const id = dock.api.activePanel?.id;
      restore(dock, layout);
      if (id !== undefined) {
        dock.api.getPanel(id)?.api.setActive();
      }
    },
    layoutNow: () => layoutNow(dock),
    place: (tab: NewTab, asked: Parameters<typeof place>[2]) => place(dock, tab, asked),
    opensFilesAtSide: () => opensAtSide(dock, "files"),
    placeAside: (tab: NewTab, aside: Aside) => placeAside(dock, tab, aside),
    placeAt: (tab: NewTab, at: Parameters<typeof placeAt>[2]) => placeAt(dock, tab, at),
    /** Where a tab is, for it to be put back there once these have gone. */
    placeNow: (id: string, going: ReadonlySet<string>) => {
      const group = api.getPanel(id)?.group;
      const beside = group?.panels.find((panel) => !going.has(panel.id))?.id;
      return (
        group && {
          ...(beside === undefined ? {} : { beside }),
          group: group.id,
          index: group.panels.findIndex((panel) => panel.id === id),
          area: areaIn(dock, group),
        }
      );
    },
    placeBack: (tab: NewTab, at: Parameters<typeof placeBack>[2]) => placeBack(dock, tab, at),
    placeInstead: (old: IDockviewPanel, tab: NewTab) => placeInstead(dock, old, tab),
    offer: (tab: NewTab) => {
      offer(dock, tab);
    },
    tidyUp: () => {
      tidyUp(dock);
    },
    toggleAside: (aside: Aside) => toggleAside(dock, aside),
    stateOf: (aside: Aside) => stateOf(dock, aside),
    /** The tabs in front at the side or the bottom, that of the group the person was in last before the others. */
    frontAt: (aside: Aside) => groupsAt(dock, aside).flatMap(({ activePanel }) => activePanel ?? []),
    conversation: () => conversationIn(dock),
    /** By what they are remembered by, as long as the page is there. */
    takenAway: new Map<string, Taken>(),
    maximize: (panel: IDockviewPanel) => {
      maximize(dock, panel);
    },
    maximizedIn: (group: DockviewGroupPanel | undefined) => maximizedIn(dock.state, group),
    keep: (id: string) => {
      keep(dock, id);
    },
    isPreview: (id: string) => dock.state.previews.has(id),
    outOfSight: () => outOfSight(dock),
    groupsInOrder: () => groupsInOrder(dock),
    /** Whether the person has not hidden it. */
    isWanted: (group: DockviewGroupPanel) => !isHidden(dock, group),
  };
}
export type Arrangement = ReturnType<typeof makeArrangement>;
