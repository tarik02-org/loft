import { useEffect, useEffectEvent } from "react";

import { bringsKeyboard } from "#/page/useIsPhone.ts";

/** What lies over the page, the last one on top. */
let open: ReadonlyArray<() => void> = [];

let tellOpening: (() => void) | undefined;
/** Calls it each time that something is about to lie over the page, until what it answers is called. */
export const followOpening = (tell: () => void): (() => void) => {
  tellOpening = tell;
  return () => {
    tellOpening = undefined;
  };
};

/** Closes what is on top, if there is anything: the way back of a phone goes there first. */
export const closeTop = (): boolean => {
  const top = open.at(-1);
  top?.();
  return top !== undefined;
};

interface MayWatch {
  readonly CloseWatcher?: new () => EventTarget & { readonly destroy: () => void };
}
/** What Chrome on Android asks as somebody goes back, also where there is no page before this one. */
const watchClosing = () => {
  // SAFETY: it is this where a browser has it, and not all versions of the types know it.
  const { CloseWatcher: Watcher } = window as MayWatch;
  return Watcher === undefined ? undefined : new Watcher();
};

/** Has the way back of a phone close this first, for as long as it is open. */
export function useClosedByBack(isOpen: boolean, onClose: () => void): void {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const closeThis = () => {
      close();
    };
    tellOpening?.();
    open = [...open, closeThis];
    const watcher = bringsKeyboard() ? watchClosing() : undefined;
    watcher?.addEventListener("close", closeThis);
    return () => {
      open = open.filter((one) => one !== closeThis);
      watcher?.destroy();
    };
  }, [isOpen]);
}
