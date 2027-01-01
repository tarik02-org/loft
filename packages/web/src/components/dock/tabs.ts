import type { DockTab } from "#/components/dock/DockTab.ts";
import { CONTEXT } from "#/components/dock/tabs/context.tsx";
import { DRAFT } from "#/components/dock/tabs/draft.tsx";
import { FILE } from "#/components/dock/tabs/file.tsx";
import { FILES } from "#/components/dock/tabs/files.tsx";
import { PLUGIN } from "#/components/dock/tabs/plugin.tsx";
import { TERMINAL } from "#/components/dock/tabs/terminal.tsx";
import { TURN_DIFF } from "#/components/dock/tabs/turnDiff.tsx";
import { THREAD } from "#/components/dock/tabs/thread.tsx";
import type { KINDS } from "#/dock/tabKinds.ts";

/** All kinds of tabs, by their component. One of the app's own that is in `KINDS` and not here is a type error. */
export const TABS = {
  thread: THREAD,
  draft: DRAFT,
  terminal: TERMINAL,
  file: FILE,
  files: FILES,
  context: CONTEXT,
  turnDiff: TURN_DIFF,
  plugin: PLUGIN,
} as const satisfies Readonly<Record<keyof typeof KINDS | "plugin", DockTab>>;

const BY_NAME: Readonly<Record<string, DockTab>> = TABS;
export const tabNamed = (component: string): DockTab | undefined => BY_NAME[component];
