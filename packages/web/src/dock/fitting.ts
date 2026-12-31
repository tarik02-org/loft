import {
  arrangementOf,
  docked,
  gridOf,
  groupOf,
  holdingOf,
  isDocked,
  isHidden,
  measured,
  sizesNow,
} from "#/dock/grid.ts";
import type { Arranging } from "#/dock/state.ts";
import { stillHidden } from "@loft/client/tabs/asides";
import type { Aside } from "@loft/client/tabs/asides";
import type { Area, At } from "@loft/client/tabs/placement";
import { cornerOf, fitted, groupsIn, inSight, LEAST, withGroup, withoutGroup } from "@loft/client/tabs/room";

// Applies `room.ts` to the groups that dockview draws.

/** Gives each group its room, and hides those that there is none for. */
export function fit(dock: Arranging): void {
  const room = { width: dock.api.width, height: dock.api.height };
  if (room.width === 0 || room.height === 0 || dock.api.groups.length === 0) {
    return;
  }
  const grid = gridOf(dock);
  const active =
    dock.api.activeGroup !== undefined && isDocked(dock.api.activeGroup) ? dock.api.activeGroup.id : undefined;
  const { isNarrow } = dock.state;
  const away = new Set(
    // There whoever goes to a tab that is hidden sees it, and that changes nothing for a wide window.
    isNarrow
      ? []
      : docked(dock)
          .filter((group) => isHidden(dock, group))
          .map(({ id }) => id),
  );
  const usual = inSight(grid, room, { active, recent: dock.state.recent, away, isNarrow });
  const shown = dock.state.cover === undefined ? usual : new Set([dock.state.cover.group]);
  const floating = dock.api.groups.filter((group) => group.api.location.type === "floating");
  dock.set({ hasOthers: usual.size > 1 || floating.length > 0, corner: cornerOf(grid, shown) });
  for (const group of floating) {
    if (group.api.isVisible !== (dock.state.cover === undefined)) {
      group.api.setVisible(dock.state.cover === undefined);
    }
  }
  const groups = docked(dock);
  const wasShown = groups.map((group) => group.api.isVisible);
  // First those that come, or there would be nothing for a moment, and the library forgets how long that was.
  for (const isComing of [true, false]) {
    for (const group of groups) {
      if (shown.has(group.id) === isComing && group.api.isVisible !== isComing) {
        group.api.setVisible(isComing);
      }
    }
  }
  const sizes = dock.state.sizes ?? sizesNow(dock);
  dock.set({ sizes });
  const fits = fitted(grid, sizes, room, shown);
  for (const { id, area } of groupsIn(grid)) {
    const group = groupOf(dock, id);
    // The person drags the borders, and is held to the same.
    group?.api.setConstraints({
      minimumWidth: Math.min(LEAST[area].width, fits[id]?.width ?? 0),
      minimumHeight: Math.min(LEAST[area].height, fits[id]?.height ?? 0),
    });
  }
  // Twice, as what one gets is taken from its neighbours, of which a later one may have too little then.
  for (let pass = 0; pass < 2; pass += 1) {
    for (const [id, size] of Object.entries(fits)) {
      const now = groupOf(dock, id)?.api;
      if (now !== undefined && (now.width !== size.width || now.height !== size.height)) {
        now.setSize(size);
      }
    }
  }
  // Of the tabs themselves the library says it later.
  dock.set({
    seen: new Set(
      dock.api.groups.flatMap((group) => (group.api.isVisible && group.activePanel ? [group.activePanel.id] : [])),
    ),
  });
  const told = dock.store.getState();
  if (
    dock.state.hasOthers !== told.hasOthers ||
    dock.state.corner !== told.corner ||
    dock.state.cover?.group !== told.cover?.group ||
    groups.some((group, index) => group.api.isVisible !== wasShown[index])
  ) {
    dock.tell();
  }
}

/** Takes up what has changed in the groups: which there are, and what they are for. */
export function follow(dock: Arranging): void {
  const { groups } = arrangementOf(dock);
  const here = docked(dock).map(({ id }) => id);
  let sizes = dock.state.sizes ?? sizesNow(dock);
  const before = new Map(dock.state.before);
  for (const id of Object.keys(sizes.groups).filter((key) => !here.includes(key))) {
    sizes = withoutGroup(sizes, id, before.get(id));
    before.delete(id);
  }
  // What the person has made has the size that they see.
  const made = here.filter((id) => sizes.groups[id] === undefined);
  if (made.length > 0 && dock.api.width > 0 && dock.api.height > 0) {
    for (const id of made) {
      before.set(id, sizes);
    }
    sizes = measured(dock);
  }
  const { homes, recent, cover, hidden } = dock.state;
  const isThere = (id: string) => groups.some((group) => group.id === id);
  const areas = groups.filter(({ isDocked: is }) => is).map(({ area }) => area);
  dock.set({
    sizes: here.length === 0 ? undefined : sizes,
    before,
    areas: Object.fromEntries(groups.map(({ id, area }) => [id, area])),
    holding: Object.fromEntries(dock.api.groups.map((group) => [group.id, holdingOf(group)])),
    homes: Object.fromEntries(Object.entries(homes).filter(([, id]) => isThere(id))),
    recent: recent.filter(isThere),
    cover: cover?.group === dock.api.activePanel?.group.id ? cover : undefined,
    hidden: stillHidden(hidden, areas),
  });
  fit(dock);
  dock.tell();
}

/** Does something with the tabs that the person has not done by hand. */
export function ruling<Result>(dock: Arranging, change: () => Result): Result {
  const was = dock.state.isRuling;
  dock.set({ isRuling: true });
  try {
    return change();
  } finally {
    dock.set({ isRuling: was });
    if (!was) {
      follow(dock);
    }
  }
}

const AXES = { left: "row", right: "row", above: "column", below: "column" } as const;

/** Remembers the size of a group that the rule has made, before anybody measures it. */
export function noteGroup(dock: Arranging, id: string, at: Extract<At, { readonly direction: string }>, area: Area) {
  const sizes = dock.state.sizes ?? { width: dock.api.width, height: dock.api.height, groups: {} };
  dock.set({
    before: new Map([...dock.state.before, [id, sizes]]),
    sizes: withGroup(sizes, id, {
      area,
      beside: at.beside,
      axis: AXES[at.direction],
      last: (area === "main" ? null : dock.state.last[area]) ?? undefined,
    }),
  });
}

export function hide(dock: Arranging, aside: Aside, isAway: boolean) {
  const { hidden } = dock.state;
  dock.set({ hidden: new Set(isAway ? [...hidden, aside] : [...hidden].filter((one) => one !== aside)) });
  fit(dock);
  dock.tell();
}
