import { isAtWork } from "@loft/client/queries/terminals";
import { useStart } from "@loft/plugin/client/start";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { showToast } from "@loft/ui/toasts";
import type { IDockviewPanel } from "dockview-react";
import * as Effect from "effect/Effect";

import { shellOf, useCloseTab } from "#/components/dock/useCloseTab.ts";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { focusActive } from "#/dock/opening.ts";

const WHICH = ["others", "right", "left", "all"] as const;
type Which = (typeof WHICH)[number];
const LABELS: Readonly<Record<Which, string>> = {
  others: "Close others",
  right: "Close to the right",
  left: "Close to the left",
  all: "Close all",
};

/** The tabs of the same part of the screen that are meant; none where closing the tab itself does the same. */
export function tabsBeside(dock: Arrangement, id: string | undefined, which: Which): ReadonlyArray<IDockviewPanel> {
  const panels = dock.api.getPanel(id ?? "")?.group.panels ?? [];
  const at = panels.findIndex((panel) => panel.id === id);
  switch (which) {
    case "others":
      return panels.filter((panel) => panel.id !== id);
    case "right":
      return panels.slice(at + 1);
    case "left":
      return panels.slice(0, Math.max(0, at));
    case "all":
      return panels.length > 1 ? panels : [];
  }
}

const kept = (count: number, one: string, several: string): ReadonlyArray<string> =>
  count === 0 ? [] : [count === 1 ? one : `${count} ${several}`];

/** Closes several tabs with one press, but for those by which something would be lost. */
export function useCloseTabs(dock: Arrangement) {
  const { closeNow, isUnsaved } = useCloseTab(dock);
  const start = useStart();
  const close = (panels: ReadonlyArray<IDockviewPanel>, stay: IDockviewPanel | undefined) => {
    const { activePanel } = dock.api;
    if (activePanel !== undefined && stay !== undefined && panels.includes(activePanel)) {
      stay.api.setActive();
    }
    closeNow(panels);
    if (dock.api.activePanel !== activePanel) {
      focusActive(dock);
    }
  };
  return (id: string | undefined, which: Which) => {
    const stay = which === "all" ? undefined : dock.api.getPanel(id ?? "");
    const panels = tabsBeside(dock, id, which);
    const unsaved = panels.filter(isUnsaved);
    const shells = panels.flatMap((panel) => {
      const shell = shellOf(panel);
      return shell === undefined ? [] : [{ panel, shell }];
    });
    close(
      panels.filter((panel) => !unsaved.includes(panel) && shellOf(panel) === undefined),
      stay,
    );
    start(
      Effect.forEach(
        shells,
        ({ panel, shell }) =>
          Effect.map(isAtWork(shell), (is) => {
            // At once, and not with the last one: somebody may begin something in it.
            if (!is && dock.api.getPanel(panel.id) !== undefined) {
              close([panel], stay);
            }
            return is;
          }),
        { concurrency: "unbounded" },
      ).pipe(
        Effect.map((atWork) => {
          const files = unsaved.length;
          const terminals = atWork.filter((is) => is).length;
          const says = [
            ...kept(files, "a file that isn't saved", "files that aren't saved"),
            ...kept(terminals, "a terminal at work", "terminals at work"),
          ];
          if (says.length > 0) {
            showToast({ says: `Kept ${says.length > 1 ? `${files + terminals}: ` : ""}${says.join(", ")}` });
          }
        }),
      ),
    );
  };
}

/** The same for the menu of a tab. */
export function useCloseTabsEntry(dock: Arrangement, id: string): () => MenuEntry {
  const closeTabs = useCloseTabs(dock);
  return () => {
    const items = WHICH.filter((which) => tabsBeside(dock, id, which).length > 0).map((which) => ({
      label: LABELS[which],
      onSelect: () => {
        closeTabs(id, which);
      },
    }));
    return items.length > 0 && { label: "Close more", items };
  };
}
