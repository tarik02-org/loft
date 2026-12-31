import type { MenuEntry } from "#/base/ContextMenu.tsx";
import { ExternalLinkIcon, LinkIcon, PanelRightOpenIcon } from "lucide-react";

interface LinkActions {
  /** For one that the app shows itself. */
  readonly open: (() => void) | undefined;
  readonly openInBrowser: () => void;
  readonly copy: () => void;
}

/** What the right button offers on a link. "Copy link" would be that to the message which the link is in. */
export const linkEntries = ({ open, openInBrowser, copy }: LinkActions): ReadonlyArray<MenuEntry> => [
  open !== undefined && { label: "Open", icon: PanelRightOpenIcon, onSelect: open },
  { label: "Open in browser", icon: ExternalLinkIcon, onSelect: openInBrowser },
  { label: "Copy link address", icon: LinkIcon, onSelect: copy },
];

/** Whether a link has this menu: it leads out of the app, or is one that the app opens itself. */
export const hasLinkMenu = (address: string, isOpenedHere: boolean, origin: string): boolean => {
  const url = URL.parse(address);
  return url !== null && /^https?:$/.test(url.protocol) && (isOpenedHere || url.origin !== origin);
};
