import type { TabKind } from "@loft/plugin/client/Tab";
import { CONVERSATION, TERMINAL } from "@loft/client/tabs/placement";
import { addedTo } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";
import { TabKinds } from "@loft/plugin/web/Tab";
import type { TabKindLabel } from "@loft/plugin/web/Tab";
import { FileDiffIcon, FileIcon, FolderIcon, LayersIcon, MessageSquareIcon, SquareTerminalIcon } from "lucide-react";

const conversation = {
  name: CONVERSATION,
  area: "main",
  isLookedAt: false,
  isMaximized: false,
  isOffered: false,
} as const;

/** The app's own tabs, by their component. Those of plugins say it themselves. */
export const KINDS = {
  thread: conversation,
  draft: conversation,
  terminal: { name: TERMINAL, area: "bottom", isLookedAt: false, isMaximized: false, isOffered: false },
  file: { name: "file", area: "main", isLookedAt: true, isMaximized: false, isOffered: false },
  files: { name: "files", area: "side", isLookedAt: false, isMaximized: false, isOffered: false },
  turnDiff: { name: "turnDiff", area: "main", isLookedAt: true, isMaximized: true, isOffered: false },
  context: { name: "context", area: "side", isLookedAt: true, isMaximized: false, isOffered: false },
} as const satisfies Readonly<Record<string, TabKind>>;

/** What a person calls them, on their tabs too where there is one of a kind. A new kind is not complete without. */
export const LABELS: Readonly<Record<(typeof KINDS)[keyof typeof KINDS]["name"], TabKindLabel>> = {
  conversation: { title: "Threads", icon: MessageSquareIcon },
  terminal: { title: "Terminals", icon: SquareTerminalIcon },
  file: { title: "Open files", icon: FileIcon },
  files: { title: "Files", icon: FolderIcon },
  turnDiff: { title: "Turn diff", icon: FileDiffIcon },
  context: { title: "Context", icon: LayersIcon },
};

export interface KnownKind extends TabKindLabel {
  readonly kind: TabKind;
}

/** All kinds of tabs that a person can say something of, those of plugins last. */
export function knownKinds(contributed: ReadonlyArray<Contributed>): ReadonlyArray<KnownKind> {
  const own = new Map(Object.values(KINDS).map((kind) => [kind.name, { ...LABELS[kind.name], kind }]));
  const ofPlugins = new Map<string, KnownKind>();
  for (const { thing } of addedTo(contributed, TabKinds)) {
    const { kind, kindLabel, name } = thing;
    // Of several that count as one, the one that they count as says what is usual.
    const isItself = kind.name.endsWith(`/${name}`);
    if (kindLabel !== undefined && (isItself || !ofPlugins.has(kind.name))) {
      ofPlugins.set(kind.name, { ...kindLabel, kind });
    }
  }
  return [...own.values(), ...ofPlugins.values()];
}
