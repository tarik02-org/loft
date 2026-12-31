import { onResize } from "@loft/ui/onResize";
import { useEffect, useLayoutEffect } from "react";
import type { RefObject } from "react";

import type { Arrangement } from "#/dock/Arrangement.ts";

export function useDockSize(frame: RefObject<HTMLElement | null>, dock: Arrangement | undefined) {
  useLayoutEffect(() => {
    const element = frame.current;
    if (element === null || dock === undefined) {
      return undefined;
    }
    const fill = () => {
      dock.api.layout(element.clientWidth, element.clientHeight);
      dock.fit();
      // Dockview puts what is in the tabs over their places only in the next frame.
      for (const { api: tab, view } of dock.api.panels) {
        const shown = view.content.element.closest<HTMLElement>(".dv-render-overlay");
        const place = tab.group.element.querySelector(".dv-content-container")?.getBoundingClientRect();
        const origin = shown?.parentElement?.getBoundingClientRect();
        if (tab.isVisible && shown !== null && place !== undefined && origin !== undefined) {
          shown.style.left = `${place.left - origin.left}px`;
          shown.style.top = `${place.top - origin.top}px`;
          shown.style.width = `${place.width}px`;
          shown.style.height = `${place.height}px`;
        }
      }
    };
    fill();
    return onResize([element], fill);
  }, [frame, dock]);
  useEffect(
    () => (frame.current === null || dock === undefined ? undefined : dock.follow(frame.current)),
    [frame, dock],
  );
}
