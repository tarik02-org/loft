import type { TabKind } from "@loft/plugin/client/Tab";
import type { DockviewGroupPanel, IDockviewPanel, SerializedDockview } from "dockview-react";

import type { Aside } from "@loft/client/tabs/asides";
import { kindAs } from "@loft/client/tabs/panelSettings";
import { areaOf } from "@loft/client/tabs/placement";
import type { Area, Arrangement, Cover } from "@loft/client/tabs/placement";
import { groupsIn, withHidden } from "@loft/client/tabs/room";
import type { Grid, Sizes } from "@loft/client/tabs/room";
import type { Arranging } from "#/dock/state.ts";
import { KINDS } from "#/dock/tabKinds.ts";
import { decodePluginTab } from "@loft/client/tabs/tabParams";
import { tabNow } from "#/plugins/plugins.ts";

// What dockview draws, as `placement.ts` and `room.ts` want to know it.

/** Those of the app itself. */
const OWN_KINDS: Readonly<Record<string, TabKind>> = KINDS;

/** One of a plugin that does not run says nothing of itself, and stays where it is. */
export function usualKindOf(component: string, params: unknown): TabKind {
  const own = OWN_KINDS[component];
  if (own !== undefined) {
    return own;
  }
  const address = decodePluginTab(params);
  return (
    tabNow(address)?.kind ?? {
      name: `${address.plugin}/${address.tab}`,
      area: "side",
      isLookedAt: false,
      isMaximized: false,
      isOffered: false,
    }
  );
}
/** As the person wants it. */
export const kindOf = (dock: Arranging, component: string, params: unknown) =>
  kindAs(usualKindOf(component, params), dock.panels());
export const kindOfPanel = (dock: Arranging, { api, params }: IDockviewPanel) => kindOf(dock, api.component, params);

export const isDocked = (group: DockviewGroupPanel) => group.api.location.type === "grid";
export const groupOf = (dock: Arranging, id: string | undefined) => dock.api.groups.find((group) => group.id === id);

export const holdingOf = (group: DockviewGroupPanel): string =>
  [...new Set(group.panels.map((panel) => usualKindOf(panel.api.component, panel.params).name))].toSorted().join(" ");

/** What a group is for. A person who says that its kind opens elsewhere from now on does not make it another one. */
export function areaIn(dock: Arranging, group: DockviewGroupPanel): Area {
  const { areas, holding } = dock.state;
  const before = areas[group.id];
  return before !== undefined && holding[group.id] === holdingOf(group)
    ? before
    : areaOf(
        group.panels.map((panel) => kindOfPanel(dock, panel)),
        before,
      );
}

export function arrangementOf(dock: Arranging): Arrangement {
  const { homes, previews, recent } = dock.state;
  const at = new Map(orderOf(dock).map((id, index) => [id, index]));
  return {
    groups: dock.api.groups
      .toSorted((one, other) => (at.get(one.id) ?? at.size) - (at.get(other.id) ?? at.size))
      .map((group) => ({
        id: group.id,
        area: areaIn(dock, group),
        isDocked: isDocked(group),
        tabs: group.panels.map((panel) => ({ id: panel.id, kind: kindOfPanel(dock, panel) })),
      })),
    homes,
    previews,
    recent,
  };
}

type DrawnGrid = SerializedDockview["grid"]["root"];

export function gridOf(dock: Arranging): Grid {
  // Not the enum of Dockview, which would bring all of it to pages without a dock.
  const { root, orientation }: { readonly root: DrawnGrid; readonly orientation: string } = dock.api.toJSON().grid;
  const areaOfId = (id: string): Area => {
    const group = groupOf(dock, id);
    return group === undefined ? areaOf([], undefined) : areaIn(dock, group);
  };
  const read = ({ data }: DrawnGrid, isRow: boolean): Grid =>
    Array.isArray(data)
      ? { axis: isRow ? "row" : "column", children: data.map((child) => read(child, !isRow)) }
      : { id: data.id, area: areaOfId(data.id) };
  return read(root, orientation === "HORIZONTAL");
}

/** The groups of the grid, from left to right and down. */
const orderOf = (dock: Arranging): ReadonlyArray<string> => groupsIn(gridOf(dock)).map(({ id }) => id);

export const docked = (dock: Arranging) => dock.api.groups.filter(isDocked);
export const sizesNow = (dock: Arranging): Sizes => ({
  width: dock.api.width,
  height: dock.api.height,
  groups: Object.fromEntries(docked(dock).map(({ id, api: { width, height } }) => [id, { width, height }])),
});
const allInSight = (dock: Arranging) => docked(dock).every((group) => group.api.isVisible);

/** What is beside the conversations where this group is; nothing if it is among them, or floats. */
export function asideWith(dock: Arranging, group: DockviewGroupPanel): Aside | undefined {
  const area = areaIn(dock, group);
  return isDocked(group) && area !== "main" ? area : undefined;
}
export function isHidden(dock: Arranging, group: DockviewGroupPanel): boolean {
  const aside = asideWith(dock, group);
  return aside !== undefined && dock.state.hidden.has(aside);
}

/** The sizes now, and of what is out of sight those that it had, as if there were room for it. */
export function measured(dock: Arranging): Sizes {
  const now = sizesNow(dock);
  const { sizes = now } = dock.state;
  if (allInSight(dock)) {
    return now;
  }
  const seen = docked(dock).filter((group) => group.api.isVisible);
  const { width, height } = sizes;
  const groups = {
    ...sizes.groups,
    ...Object.fromEntries(
      seen.map(({ id, api: own }) => [
        id,
        { width: (own.width * width) / now.width, height: (own.height * height) / now.height },
      ]),
    ),
  };
  return withHidden(gridOf(dock), { width, height, groups }, new Set(seen.map(({ id }) => id)));
}

export const coverOf = (panel: IDockviewPanel): Cover => ({
  id: panel.id,
  group: panel.group.id,
  kind: usualKindOf(panel.api.component, panel.params).name,
});

/** The groups from left to right and down, also those out of sight. */
export const groupsInOrder = (dock: Arranging): ReadonlyArray<DockviewGroupPanel> =>
  orderOf(dock).flatMap((id) => groupOf(dock, id) ?? []);
