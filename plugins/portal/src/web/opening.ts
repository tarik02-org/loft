import type { MenuEntry } from "@loft/ui/ContextMenu";
import { copyText } from "@loft/ui/copying";
import { DoorOpenIcon, LinkIcon, ShapesIcon } from "lucide-react";

import type { Portal } from "../Portal.ts";

/** Of what one leads to. */
export const iconOf = ({ target }: Pick<Portal, "target">) => (target._tag === "Craft" ? ShapesIcon : DoorOpenIcon);

export const openPortal = ({ url }: Pick<Portal, "url">): void => {
  window.open(url, "_blank", "noopener");
};

export const copyEntry = ({ url }: Pick<Portal, "url">): MenuEntry => ({
  label: "Copy link",
  icon: LinkIcon,
  onSelect: () => {
    copyText(url);
  },
});
