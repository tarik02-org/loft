import type { DockviewGroupPanel, IDockviewHeaderActionsProps } from "dockview-react";
import { useCallback, useContext, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { createStore, useStore } from "zustand";

import { PanelContext } from "#/dock/panel.ts";

// A tab has its controls in the strip of its group, where they lie over nothing. Dockview draws that strip and knows
// nothing of what is in a tab, so the tab brings them there.

const makeStripEnds = () => createStore<ReadonlyMap<DockviewGroupPanel, HTMLElement>>(() => new Map());
const stripEnds = makeStripEnds();

/** The end of the strip of tabs of a group. */
export function TabHeaderEnd({ group }: Pick<IDockviewHeaderActionsProps, "group">) {
  // By hand: with another function the end would be taken away and brought anew, and all that is in it drawn again.
  const place = useCallback(
    (element: HTMLDivElement) => {
      stripEnds.setState((ends) => new Map([...ends, [group, element]]), true);
      return () => {
        stripEnds.setState((ends) => new Map([...ends].filter(([other]) => other !== group)), true);
      };
    },
    [group],
  );
  return <div ref={place} className="flex h-full items-center empty:hidden" />;
}

/** Shows something at the end of the strip that this tab is in, while the tab is in front there. */
export function InTabHeader({ children }: { readonly children: ReactNode }) {
  const panel = useContext(PanelContext);
  // By hand: with another function it is subscribed anew.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const subscriptions = [panel?.api.onDidVisibilityChange(onChange), panel?.api.onDidGroupChange(onChange)];
      return () => {
        for (const subscription of subscriptions) {
          subscription?.dispose();
        }
      };
    },
    [panel],
  );
  const group = useSyncExternalStore(subscribe, () => (panel?.api.isVisible === true ? panel.api.group : undefined));
  const end = useStore(stripEnds, (ends) => (group === undefined ? undefined : ends.get(group)));
  return end === undefined ? null : createPortal(children, end);
}
