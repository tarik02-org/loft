import type { ShellWindow } from "@loft/domain/Shell";

import { browser } from "#/host/browser.ts";
import type { Host } from "#/host/Host.ts";
import { makeShell } from "#/host/shell.ts";

declare global {
  interface Window extends ShellWindow {}
}

/** Where this page runs. */
export const host: Host = window.loftShell === undefined ? browser : makeShell(window.loftShell);
