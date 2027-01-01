import type { IDockviewPanel } from "dockview-react";

import { fit, follow } from "#/dock/fitting.ts";
import { areaIn, arrangementOf, asideWith, coverOf, docked, isDocked, kindOfPanel, measured } from "#/dock/grid.ts";
import { put, showLast } from "#/dock/placing.ts";
import { enter, withOrWithout, without } from "#/dock/state.ts";
import type { Arranging } from "#/dock/state.ts";
import { CONVERSATION, coverAfter, placeOf } from "@loft/client/tabs/placement";

// What the person does with the tabs by hand.

/** Leads back from tabs that were closed. The library would take the one that came last, also if nobody was in it. */
function goBack(dock: Arranging, closed: ReadonlySet<string>) {
  const { visited } = dock.state;
  const { activePanel } = dock.api;
  if (activePanel === undefined || !closed.has(visited[0] ?? "")) {
    return;
  }
  const last = visited.find((id) => activePanel.group.panels.some((panel) => panel.id === id));
  if (last !== undefined && last !== activePanel.id) {
    dock.api.getPanel(last)?.api.setActive();
  }
}

/** A tab that an agent has opened is looked at. If it has waited in a group for other things, it goes to its own now. */
function look(dock: Arranging, panel: IDockviewPanel) {
  if (!dock.state.marked.has(panel.id)) {
    return;
  }
  const isWaiting = dock.state.waiting.has(panel.id);
  dock.set({ marked: without(dock.state.marked, panel.id), waiting: without(dock.state.waiting, panel.id) });
  dock.tell();
  const arrangement = arrangementOf(dock);
  const kind = kindOfPanel(dock, panel);
  const now = arrangement.groups.find(({ id }) => id === panel.group.id);
  if (!isWaiting || now === undefined || now.area === kind.area || dock.state.homes[kind.name] === now.id) {
    return;
  }
  const others = arrangement.groups.map((group) => ({
    ...group,
    tabs: group.tabs.filter(({ id }) => id !== panel.id),
  }));
  // Not while the library is still at showing it.
  window.requestAnimationFrame(() => {
    if (dock.api.getPanel(panel.id) !== undefined) {
      put(
        dock,
        { id: panel.id, component: panel.api.component },
        placeOf({ ...arrangement, groups: others }, { id: panel.id, kind, press: "keep" }),
      );
    }
  });
}

/** Keeps to the rule while the person moves tabs and borders, and learns from it. */
export function follows(dock: Arranging, element: HTMLElement): () => void {
  let closed: ReadonlySet<string> = new Set();
  const cover = () => {
    const { activePanel } = dock.api;
    if (activePanel === undefined) {
      dock.set({ cover: undefined });
      return;
    }
    const kind = kindOfPanel(dock, activePanel);
    const wasSeen = dock.state.seen.has(activePanel.id);
    dock.set({
      cover: coverAfter(
        dock.state.cover,
        coverOf(activePanel),
        !wasSeen &&
          kind.isMaximized &&
          !dock.state.restored.has(kind.name) &&
          isDocked(activePanel.group) &&
          // Who opens it in another place wants it there, beside what they have.
          areaIn(dock, activePanel.group) === kind.area,
      ),
    });
  };
  /** It is neither looked at only nor new any more. */
  const forget = (id: string) => {
    const { previews, marked, waiting } = dock.state;
    dock.set({ previews: without(previews, id), marked: without(marked, id), waiting: without(waiting, id) });
  };
  const subscriptions = [
    dock.api.onDidMovePanel(({ panel, from, to }) => {
      if (dock.state.isRuling) {
        return;
      }
      forget(panel.id);
      if (from !== to) {
        showLast(dock, from);
      }
      const kind = kindOfPanel(dock, panel);
      if (kind.name !== CONVERSATION && (from !== to || to.panels.length === 1)) {
        dock.set({ homes: { ...dock.state.homes, [kind.name]: to.id } });
        dock.set({ restored: withOrWithout(dock.state.restored, kind.name, kind.isMaximized) });
      }
    }),
    dock.api.onDidMutateLayout(() => {
      if (closed.size > 0) {
        goBack(dock, closed);
        cover();
        dock.set({ visited: dock.state.visited.filter((id) => !closed.has(id)) });
        closed = new Set();
      }
      if (!dock.state.isRuling) {
        follow(dock);
      }
    }),
    dock.api.onDidRemovePanel(({ id }) => {
      closed = new Set([...closed, id]);
      forget(id);
    }),
    dock.api.onDidActivePanelChange(({ panel }) => {
      if (panel === undefined) {
        return;
      }
      enter(dock, panel.group);
      const aside = asideWith(dock, panel.group);
      dock.set({ hidden: new Set([...dock.state.hidden].filter((one) => one !== aside)) });
      // Until it is known what has closed, what comes up instead was not chosen by anybody.
      if (closed.size === 0) {
        cover();
        dock.set({ visited: [panel.id, ...dock.state.visited.filter((id) => id !== panel.id)] });
      }
      if (!dock.state.isRuling) {
        fit(dock);
        look(dock, panel);
      }
    }),
  ];
  const onBorderMoved = () => {
    const seen = docked(dock).filter((group) => group.api.isVisible);
    dock.set({ sizes: measured(dock), before: new Map() });
    const lengthOf = (area: "side" | "bottom"): number | null => {
      const [only, ...more] = seen.filter(({ id }) => dock.state.areas[id] === area);
      const size = only === undefined || more.length > 0 ? undefined : dock.state.sizes?.groups[only.id];
      return (area === "side" ? size?.width : size?.height) ?? dock.state.last[area];
    };
    dock.set({ last: { side: lengthOf("side"), bottom: lengthOf("bottom") } });
    dock.tell();
  };
  const onPointerDown = ({ target }: PointerEvent) => {
    if (!(target instanceof Element) || target.closest(".dv-sash") === null) {
      return;
    }
    window.addEventListener("pointerup", onBorderMoved, { once: true });
  };
  element.addEventListener("pointerdown", onPointerDown, { capture: true });
  return () => {
    for (const subscription of subscriptions) {
      subscription.dispose();
    }
    element.removeEventListener("pointerdown", onPointerDown, { capture: true });
  };
}
