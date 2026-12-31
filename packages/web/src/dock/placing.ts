import type { DockviewGroupPanel, IDockviewPanel } from "dockview-react";

import { panelsNow } from "@loft/client/queries/settings";
import { hide, noteGroup, ruling } from "#/dock/fitting.ts";
import { areaIn, arrangementOf, asideWith, groupOf, kindOf, kindOfPanel } from "#/dock/grid.ts";
import { withOrWithout, without } from "#/dock/state.ts";
import type { Arranging } from "#/dock/state.ts";
import type { Aside } from "@loft/client/tabs/asides";
import { comesUp } from "@loft/client/tabs/panelSettings";
import { newGroup, placeOf, tidied } from "@loft/client/tabs/placement";
import type { Area, At, Place, Wanted } from "@loft/client/tabs/placement";
import type { KINDS } from "#/dock/tabKinds.ts";

// Applies `placement.ts` to the tabs that dockview draws.

const positionOf = (at: At) =>
  at.group === undefined
    ? at.beside === undefined
      ? { direction: at.direction }
      : { referenceGroup: at.beside, direction: at.direction }
    : { referenceGroup: at.group, index: at.index };

export interface NewTab {
  readonly id: string;
  readonly component: string;
  readonly params?: object;
}

/**
 * Has the tab in front that the person was in last, in a group that the one in front has just left. The library would
 * take the one that came last, also if nobody was in it.
 */
export function showLast(dock: Arranging, group: DockviewGroupPanel): void {
  const last = dock.state.visited.flatMap((id) => group.panels.find((panel) => panel.id === id) ?? [])[0];
  if (last !== undefined && last !== group.activePanel) {
    group.model.openPanel(last, { skipSetGroupActive: true });
  }
}

export function put(
  dock: Arranging,
  tab: NewTab,
  { at, instead, isInFront, isShown, isPreview, isMarked }: Place,
  area?: Area,
): IDockviewPanel {
  if (isInFront) {
    // Who asks for one that is in sight already has it come up as any other.
    dock.set({ seen: without(dock.state.seen, tab.id) });
  }
  const placed = ruling(dock, () => {
    const open = dock.api.getPanel(tab.id);
    let panel: IDockviewPanel;
    if (open === undefined) {
      const isFirst = at === undefined || (at.group === undefined && dock.api.groups.length === 0);
      panel = dock.api.addPanel({
        ...tab,
        inactive: !isInFront && dock.api.activePanel !== undefined,
        ...(isFirst ? {} : { position: positionOf(at) }),
      });
    } else {
      panel = open;
      if (at !== undefined) {
        const target =
          at.group === undefined
            ? dock.api.addGroup({ ...positionOf(at), skipSetActive: true })
            : groupOf(dock, at.group);
        if (target !== undefined) {
          const { group } = open;
          const wasInFront = group.activePanel === open;
          open.api.moveTo({
            group: target,
            ...(at.group === undefined ? {} : { index: at.index }),
            skipSetActive: !isInFront,
          });
          if (wasInFront && target !== group) {
            showLast(dock, group);
          }
        }
      }
    }
    if (at !== undefined) {
      const waits =
        instead === undefined
          ? isMarked && at.group !== undefined && dock.state.areas[at.group] !== kindOfPanel(panel).area
          : dock.state.waiting.has(instead);
      dock.set({
        waiting: withOrWithout(dock.state.waiting, tab.id, waits),
        marked: without(dock.state.marked, tab.id),
      });
    }
    if (at !== undefined && at.group === undefined) {
      noteGroup(dock, panel.group.id, at, area ?? kindOfPanel(panel).area);
      if (area !== undefined) {
        dock.set({ areas: { ...dock.state.areas, [panel.group.id]: area } });
      }
    }
    dock.set({ previews: withOrWithout(dock.state.previews, tab.id, isPreview) });
    const given = instead === undefined ? undefined : dock.api.getPanel(instead);
    if (given !== undefined) {
      dock.api.removePanel(given);
    }
    if (isShown) {
      panel.group.model.openPanel(panel, { skipSetGroupActive: true });
    }
    return panel;
  });
  // Only now it is known whether there was room for it.
  if (isMarked) {
    dock.set({ marked: withOrWithout(dock.state.marked, tab.id, !dock.state.seen.has(tab.id)) });
    dock.tell();
  }
  return placed;
}

/** Opens a tab where the rule wants it, or shows the one there is. */
export function place(dock: Arranging, tab: NewTab, asked: Pick<Wanted, "press" | "from">): IDockviewPanel {
  const panel = put(
    dock,
    tab,
    placeOf(arrangementOf(dock), { id: tab.id, kind: kindOf(tab.component, tab.params), ...asked }),
  );
  // Who opens something behind sees that it has come.
  const aside = asideWith(dock, panel.group);
  if (asked.press === "behind" && aside !== undefined && dock.state.hidden.has(aside)) {
    hide(dock, aside, false);
  }
  return panel;
}

/** Puts a tab where it was, or where its kind opens if that part of the screen is gone. */
export function placeBack(
  dock: Arranging,
  tab: NewTab,
  {
    group,
    index,
    area,
    beside = "",
  }: { readonly group: string; readonly index: number; readonly area: Area; readonly beside?: string },
): IDockviewPanel {
  const same = groupOf(dock, group);
  const there =
    dock.api.getPanel(beside)?.group ?? (same !== undefined && areaIn(dock, same) === area ? same : undefined);
  return there === undefined
    ? place(dock, tab, { press: "keep" })
    : put(dock, tab, {
        at: { group: there.id, index: Math.min(index, there.panels.length) },
        instead: undefined,
        isPreview: false,
        isInFront: true,
        isShown: false,
        isMarked: false,
      });
}

/** Opens a tab in a new group at the side or the bottom, whatever its kind says. */
export function placeAside(dock: Arranging, tab: NewTab, aside: Aside): IDockviewPanel {
  return put(
    dock,
    tab,
    {
      at: newGroup(arrangementOf(dock), aside),
      instead: undefined,
      isPreview: false,
      isInFront: true,
      isShown: false,
      isMarked: false,
    },
    aside,
  );
}

/** Whether a kind of the app's own opens at the side, if nobody says otherwise. */
export const opensAtSide = (component: keyof typeof KINDS): boolean => kindOf(component, undefined).area === "side";

/** Has a tab for what an agent opens or uses, as far as the person wants to see it. */
export function offer(dock: Arranging, tab: NewTab): void {
  const how = comesUp(kindOf(tab.component, tab.params), panelsNow());
  if (how !== "off") {
    place(dock, tab, { press: how === "front" ? "show" : "offer", from: undefined });
  }
}

/** Opens a tab beside the group that the person is in, as they say it. */
export const placeBeside = (dock: Arranging, tab: NewTab, direction: "right" | "below"): IDockviewPanel =>
  put(dock, tab, {
    at: { beside: dock.api.activeGroup?.id, direction },
    instead: undefined,
    isPreview: false,
    isInFront: true,
    isShown: false,
    isMarked: false,
  });

/** Puts a tab where another one is, which goes. It is looked at, or kept, as that was. */
export function placeInstead(dock: Arranging, old: IDockviewPanel, tab: NewTab): IDockviewPanel {
  const { previews, marked } = dock.state;
  dock.set({ visited: [...new Set(dock.state.visited.map((id) => (id === old.id ? tab.id : id)))] });
  return put(dock, tab, {
    at:
      dock.api.getPanel(tab.id) === undefined
        ? { group: old.group.id, index: old.group.panels.indexOf(old) + 1 }
        : undefined,
    instead: old.id,
    isPreview: previews.has(old.id),
    isInFront: false,
    isShown: false,
    isMarked: marked.has(old.id),
  });
}

/** One group for each area again, where they usually are, with all tabs that there are. */
export function tidyUp(dock: Arranging): void {
  const { activePanel } = dock.api;
  const { recent } = dock.state;
  /** The tabs in front, with their groups. */
  const fronts = new Map(dock.api.groups.map((group) => [group.activePanel?.id, group.id]));
  ruling(dock, () => {
    const plan = tidied(arrangementOf(dock));
    dock.set({
      homes: {},
      last: { side: null, bottom: null },
      cover: undefined,
      restored: new Set(),
      sizes: { width: dock.api.width, height: dock.api.height, groups: {} },
    });
    const targets = new Map<Area, string>();
    for (const { area, group, tabs } of plan) {
      const at: Extract<At, { readonly direction: string }> =
        area === "bottom"
          ? { beside: targets.get("main"), direction: "below" }
          : { beside: undefined, direction: area === "main" ? "left" : "right" };
      const kept = area === "main" ? groupOf(dock, group) : undefined;
      const target = kept ?? dock.api.addGroup({ ...positionOf(at), skipSetActive: true });
      targets.set(area, target.id);
      for (const [index, id] of tabs.entries()) {
        const panel = dock.api.getPanel(id);
        if (panel !== undefined && (panel.group !== target || target.panels.indexOf(panel) !== index)) {
          panel.api.moveTo({ group: target, index, skipSetActive: true });
        }
      }
      noteGroup(dock, target.id, at, area);
      // The one that the person was in last, of those that were in front of their groups.
      const front = recent.flatMap((one) => tabs.find((id) => fronts.get(id) === one) ?? [])[0];
      dock.api.getPanel(front ?? "")?.api.setActive();
    }
    dock.set({ before: new Map() });
    activePanel?.api.setActive();
  });
}
