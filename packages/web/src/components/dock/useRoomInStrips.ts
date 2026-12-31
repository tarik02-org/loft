import { onResize } from "@loft/ui/onResize";
import { leaveRoom, onTitleBar } from "@loft/ui/titleBar";
import { useEffect } from "react";
import type { RefObject } from "react";

import type { Arrangement } from "#/dock/Arrangement.ts";
import { useDockEvent } from "#/dock/useDockEvent.ts";

const lookIn = (element: HTMLElement | null) => {
  if (element !== null) {
    leaveRoom(element.querySelectorAll<HTMLElement>(".dv-tabs-and-actions-container"));
  }
};

/** Keeps the tabs clear of the buttons of a window that has no frame, whichever groups are at its top. */
export function useRoomInStrips(frame: RefObject<HTMLElement | null>, dock: Arrangement | undefined) {
  useDockEvent(dock?.api.onDidLayoutChange, () => {
    lookIn(frame.current);
  });
  useEffect(() => {
    const element = frame.current;
    if (dock === undefined || element === null) {
      return undefined;
    }
    const look = () => {
      lookIn(element);
    };
    look();
    const unobserve = onResize([element], look);
    const unfollow = onTitleBar(look);
    return () => {
      unobserve();
      unfollow();
    };
  }, [frame, dock]);
}
