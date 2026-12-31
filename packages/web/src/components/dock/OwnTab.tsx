import type { MenuEntry } from "@loft/ui/ContextMenu";

import { useShortcuts } from "@loft/client/commands/context";
import type { TabProps } from "#/components/dock/DockTab.ts";
import { TabFrame } from "#/components/dock/TabFrame.tsx";
import type { TabFrameProps } from "#/components/dock/TabFrame.tsx";
import { arrangeEntries, closeEntry, mentionEntry, useMentionTab } from "#/components/dock/tabMenu.ts";
import { useCloseTab } from "#/components/dock/useCloseTab.ts";
import { useReopenEntry } from "#/components/dock/useReopenTab.ts";

interface OwnTabProps extends TabProps, Pick<TabFrameProps, "title" | "icon" | "dot"> {
  /** What its menu begins with, in place of speaking of it in a message. */
  readonly begins?: (() => ReadonlyArray<MenuEntry>) | undefined;
  /** What closing it is called, if that ends something. */
  readonly closing?: string;
}

/** A tab of the app itself. */
export function OwnTab({ api, dock, params, title, icon, dot, begins, closing = "Close" }: OwnTabProps) {
  const mention = useMentionTab({ api, dock });
  const closeTab = useCloseTab(dock);
  const reopenEntry = useReopenEntry(dock);
  const { labelOf } = useShortcuts();
  const close = () => {
    closeTab(api, params);
  };
  const entries = (): ReadonlyArray<MenuEntry> => {
    // Beside anything else they would be all threads.
    const others =
      api.component === "thread"
        ? dock.api.panels.filter((panel) => panel.id !== api.id && panel.api.component === "thread")
        : [];
    return [
      ...(begins === undefined ? [mentionEntry(mention())] : begins()),
      ...arrangeEntries(dock, api.id, labelOf("tab.maximize")),
      closeEntry(api, { label: closing, keys: labelOf("tab.close"), onSelect: close }),
      // Terminals stay: closing one ends what runs in it.
      others.length > 0 && {
        label: "Close other threads",
        onSelect: () => {
          for (const panel of others) {
            closeTab(panel.api, panel.params);
          }
        },
      },
      reopenEntry(),
    ];
  };
  return <TabFrame api={api} dock={dock} title={title} icon={icon} dot={dot} entries={entries} onClose={close} />;
}
