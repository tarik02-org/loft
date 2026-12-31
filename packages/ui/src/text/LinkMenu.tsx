import { isForSystem, MenuAt } from "#/base/ContextMenu.tsx";
import { copyText } from "#/base/copying.ts";
import type { MenuEntry } from "#/base/ContextMenu.tsx";
import { copyPicture, pictureAt, savePicture } from "#/page/pictures.ts";
import type { NamedPicture } from "#/page/pictures.ts";
import { OPENS_HERE_SELECTOR } from "#/text/opens.ts";
import { DownloadIcon, ImagesIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { hasLinkMenu, linkEntries } from "#/text/linkEntries.ts";

const linkAt = ({ target }: MouseEvent): HTMLAnchorElement | undefined => {
  const link = target instanceof Element ? target.closest("a[href]") : null;
  return link instanceof HTMLAnchorElement ? link : undefined;
};

/** Whether somebody has selected words with it in them: they want the menu for those. */
const isSelected = (piece: Element): boolean => {
  const selection = window.getSelection();
  return selection !== null && !selection.isCollapsed && selection.containsNode(piece, true);
};

interface Shown {
  readonly entries: ReadonlyArray<MenuEntry>;
  readonly at: { readonly x: number; readonly y: number };
}

const entriesOfLink = (link: HTMLAnchorElement): ReadonlyArray<MenuEntry> => {
  const isOpenedHere = link.matches(OPENS_HERE_SELECTOR);
  const { href } = link;
  return !hasLinkMenu(href, isOpenedHere, window.location.origin)
    ? []
    : linkEntries({
        open: isOpenedHere
          ? () => {
              link.click();
            }
          : undefined,
        openInBrowser: () => {
          window.open(href, "_blank", "noopener,noreferrer");
        },
        copy: () => {
          copyText(href);
        },
      });
};

const entriesOfPicture = (picture: NamedPicture): ReadonlyArray<MenuEntry> => [
  {
    label: "Copy image",
    icon: ImagesIcon,
    onSelect: () => {
      copyPicture(picture.url);
    },
  },
  {
    label: "Download",
    icon: DownloadIcon,
    onSelect: () => {
      savePicture(picture);
    },
  },
];

/** The menu of the right button for all links and pictures there are, wherever they are drawn. It is once on the page. */
export function LinkMenu() {
  const [shown, setShown] = useState<Shown>();
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      const link = linkAt(event);
      const picture = pictureAt(event.target);
      const entries = [
        ...(link === undefined ? [] : entriesOfLink(link)),
        ...(picture === undefined ? [] : entriesOfPicture(picture)),
      ];
      const piece = link ?? event.target;
      if (entries.length === 0 || isForSystem(event) || (piece instanceof Element && isSelected(piece))) {
        return;
      }
      event.preventDefault();
      // The message that it is in has a menu too.
      event.stopImmediatePropagation();
      setShown({ at: { x: event.clientX, y: event.clientY }, entries });
      setIsOpen(true);
    };
    window.addEventListener("contextmenu", onContextMenu, { capture: true });
    return () => {
      window.removeEventListener("contextmenu", onContextMenu, { capture: true });
    };
  }, []);
  return shown !== undefined && <MenuAt {...shown} open={isOpen} onOpenChange={setIsOpen} />;
}
