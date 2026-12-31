import { useStart } from "@loft/plugin/client/start";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { copyText } from "@loft/ui/copying";
import type { IDockviewPanelProps } from "dockview-react";
import { AtSignIcon, LayoutPanelLeftIcon, LinkIcon, Maximize2Icon, Minimize2Icon, PinIcon, XIcon } from "lucide-react";
import { useContext } from "react";

import type { Arrangement } from "#/dock/Arrangement.ts";
import type { OfDock } from "#/components/dock/DockContext.tsx";
import { intoMessageBy } from "#/components/dock/InDock.tsx";
import { showDraft } from "#/dock/opening.ts";
import { TabMentionContext } from "#/dock/tabMentions.ts";

/**
 * Speaks of a tab in the message; nothing for one that cannot be. It is found out only when somebody asks, as with the
 * menu: the tab may not be in the dock yet when it is drawn first, and has another title later.
 */
export function useMentionTab({ api, dock }: Pick<IDockviewPanelProps, "api"> & OfDock) {
  const mentionOfTab = useContext(TabMentionContext);
  const start = useStart();
  return (): (() => void) | undefined => {
    const mention = mentionOfTab(api.id);
    return mention === undefined
      ? undefined
      : () => {
          start(
            intoMessageBy(() => {
              showDraft(dock);
            }).mention(mention),
          );
        };
  };
}

export const arrangeEntries = (dock: Arrangement, panelId: string, keys?: string): ReadonlyArray<MenuEntry> => {
  const panel = dock.api.getPanel(panelId);
  const isMaximized = dock.maximizedIn(panel?.group);
  return [
    "separator",
    panel !== undefined &&
      isMaximized !== undefined && {
        label: isMaximized && panel.api.isVisible ? "Restore" : "Maximize",
        icon: isMaximized && panel.api.isVisible ? Minimize2Icon : Maximize2Icon,
        ...(panel.api.isActive ? { keys } : {}),
        onSelect: () => {
          dock.maximize(panel);
        },
      },
    dock.isPreview(panelId) && {
      label: "Keep open",
      icon: PinIcon,
      onSelect: () => {
        dock.keep(panelId);
      },
    },
    dock.api.groups.length > 1 && {
      label: "Tidy up the panels",
      icon: LayoutPanelLeftIcon,
      onSelect: () => {
        dock.tidyUp();
      },
    },
    "separator",
  ];
};

export const closeEntry = (
  api: IDockviewPanelProps["api"],
  {
    label = "Close",
    keys,
    onSelect,
  }: { readonly label?: string; readonly keys: string | undefined; readonly onSelect: () => void },
): MenuEntry => ({ label, icon: XIcon, ...(api.isActive ? { keys } : {}), onSelect });

export const mentionEntry = (mention: (() => void) | undefined): MenuEntry =>
  mention !== undefined && { label: "Mention in message", icon: AtSignIcon, onSelect: mention };

export const linkEntry = (link: string | undefined): MenuEntry =>
  link !== undefined && {
    label: "Copy link",
    icon: LinkIcon,
    onSelect: () => {
      copyText(link);
    },
  };
