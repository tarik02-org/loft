import { useIsHere, useIsSeen } from "@loft/ui/here";
import type { DockviewPanelApi } from "dockview-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useSyncExternalStore,
} from "react";

import type { Arrangement } from "#/dock/Arrangement.ts";

/** The tab something is shown in; none outside of the dock. */
export const PanelContext = createContext<{ readonly api: DockviewPanelApi; readonly dock: Arrangement } | undefined>(
  undefined,
);

const focusOf = new WeakMap<DockviewPanelApi, () => void>();

/** Lets a person type in a tab they chose. */
export const focusPanel = (api: DockviewPanelApi) => focusOf.get(api)?.();

/**
 * Focuses when it appears, by its tab too, but only in the active tab: many appear together when a layout is
 * restored, and focus would activate each.
 */
export function useFocusWhenShown(focus: () => void) {
  const panel = useContext(PanelContext);
  const isSeen = useIsSeen();
  const focusNow = useEffectEvent(() => {
    // Not from a field someone types in, such as a name in the sidebar.
    if (!(document.activeElement instanceof HTMLInputElement)) {
      focus();
    }
  });
  useEffect(() => {
    if (!isSeen) {
      return undefined;
    }
    if (panel === undefined) {
      focusNow();
      return undefined;
    }
    let frame: number | undefined;
    // Dockview unhides a tab in the next frame, and nothing hidden can be focused.
    const focusSoon = () => {
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => {
          if (panel.dock.api.activePanel?.id === panel.api.id) {
            focusNow();
          }
        });
      });
    };
    focusOf.set(panel.api, focusSoon);
    focusSoon();
    const subscription = panel.api.onDidVisibilityChange(({ isVisible }) => {
      if (isVisible) {
        focusSoon();
      }
    });
    return () => {
      if (frame !== undefined) {
        window.cancelAnimationFrame(frame);
      }
      focusOf.delete(panel.api);
      subscription.dispose();
    };
  }, [panel, isSeen]);
}

/** Whether a tab can be seen, and is not behind another one; what is in none always can. */
export function useVisible(api: Pick<DockviewPanelApi, "isVisible" | "onDidVisibilityChange"> | undefined): boolean {
  // Another function would have it follow anew each time.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const subscription = api?.onDidVisibilityChange(onChange);
      return () => {
        subscription?.dispose();
      };
    },
    [api],
  );
  return useSyncExternalStore(subscribe, () => api === undefined || api.isVisible);
}

/** The same of the tab that something is in, where its project is there too. */
export const useInFront = (): boolean => [useVisible(useContext(PanelContext)?.api), useIsHere()].every(Boolean);

/** For keys, which are for one conversation of all there are: asks whether it is the one that this component is in. */
export function useConversation() {
  const panel = useContext(PanelContext);
  const isHere = useIsHere();
  return useMemo(() => {
    const isCurrent = () => panel === undefined || panel.dock.conversation()?.id === panel.api.id;
    return {
      isCurrent,
      /** And whether a person sees it. */
      isInSight: () => isHere && isCurrent() && (panel === undefined || panel.api.isVisible),
    };
  }, [panel, isHere]);
}
