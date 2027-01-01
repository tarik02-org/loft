import type { ShellDesktop } from "@loft/domain/Shell";

import type { HostDesktop } from "#/host/Host.ts";

/**
 * Creates a ref-counted store over `HostDesktop.heed` so multiple components (such as the sidebar header menu and
 * Desktop settings) share one IPC subscription and unmounting one never stops updates for the others.
 */
export function makeDesktopStore(desktop: HostDesktop | undefined) {
  let latest: ShellDesktop | undefined;
  let stop: (() => void) | undefined;
  const listeners = new Set<() => void>();

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    if (listeners.size === 1 && desktop !== undefined) {
      stop = desktop.heed((next) => {
        latest = next;
        for (const notify of listeners) {
          notify();
        }
      });
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        stop?.();
        stop = undefined;
      }
    };
  };

  return {
    subscribe,
    snapshot: () => latest,
  };
}
