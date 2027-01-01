import type { ShellDesktop } from "@loft/domain/Shell";
import { useSyncExternalStore } from "react";

import { makeDesktopStore } from "#/host/desktopStore.ts";
import { host } from "#/host/here.ts";

const shared = makeDesktopStore(host.desktop);

/** Saved servers and local server status from the desktop shell; undefined in a browser. */
export function useDesktop(): ShellDesktop | undefined {
  return useSyncExternalStore(shared.subscribe, shared.snapshot, shared.snapshot);
}
