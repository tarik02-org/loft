import { useShortcuts } from "@loft/client/commands/context";
import { useCommands } from "@loft/client/commands/offers";
import { SHELL_DOINGS } from "@loft/domain/Shell";
import type { AppMenuEntry, ShellDoing, ShellOwn } from "@loft/domain/Shell";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isDialogOpen } from "#/commands/place.ts";
import { useMenuNow } from "#/components/menu/useMenuNow.ts";
import { host } from "#/host/here.ts";

const isDoing = (own: ShellOwn): own is ShellDoing => SHELL_DOINGS.some((doing) => doing === own);

const NONE: ReturnType<ReturnType<typeof useMenuNow>> = { menus: [], entriesOf: () => [], offers: new Map() };

/** The menu of the app where the page draws it: how it opens, and what it does. */
export function useAppMenu() {
  const { platform } = useShortcuts();
  const menuNow = useMenuNow();
  const [isOpen, setIsOpen] = useState(false);
  /** As it was when it was opened. */
  const [shown, setShown] = useState(NONE);
  const trigger = useRef<HTMLButtonElement>(null);
  /** Where the person was before, and is again as something is done. */
  const before = useRef<Element>(null);
  const isByKey = useRef(false);
  const wasChosen = useRef(false);
  const isDrawn = host.appMenu === undefined || platform !== "mac";

  const change = (next: boolean) => {
    if (next) {
      before.current = document.activeElement;
      wasChosen.current = false;
      if (isDrawn) {
        setShown(menuNow(host.appMenu === undefined ? "browser" : "shell", false));
      }
    }
    setIsOpen(next);
  };
  const goBack = (): boolean => {
    const { current: element } = before;
    if (!(element instanceof HTMLElement) || !element.isConnected) {
      return false;
    }
    element.focus({ preventScroll: true });
    return true;
  };

  /** As a press of its button by the keyboard: the first entry is ready then. */
  const toggle = () => {
    if (isOpen || !isDialogOpen()) {
      isByKey.current = !isOpen;
      trigger.current?.click();
    }
  };
  const toggleNow = useEffectEvent(toggle);
  useEffect(
    () =>
      host.appMenu?.heed((news) => {
        if (news._tag === "Asked") {
          toggleNow();
        }
      }, isDrawn),
    [isDrawn],
  );
  useCommands({ "menu.open": isDrawn ? toggle : undefined }, { isInDialog: isOpen });

  return {
    isDrawn,
    isOpen,
    menus: shown.menus,
    trigger,
    onOpenChange: change,
    onChoose: (entry: AppMenuEntry) => {
      wasChosen.current = true;
      // What is done is done where the person was.
      goBack();
      if (entry._tag === "Command") {
        shown.offers.get(entry.id)?.run();
      } else if (entry._tag === "Own" && isDoing(entry.own)) {
        host.appMenu?.does(entry.own);
      }
    },
    /** Who came by a key goes back to where they were, and whoever chose something may be elsewhere by now. */
    finalFocus: () => {
      const wasByKey = isByKey.current;
      isByKey.current = false;
      return wasChosen.current ? false : !(wasByKey && goBack());
    },
  };
}
