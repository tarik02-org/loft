import { deedOf, groupOf } from "@loft/client/timeline/inSight";
import type { Work } from "@loft/client/timeline/row";
import { isApart } from "@loft/domain/ThreadView";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { EyeIcon, EyeOffIcon, PinIcon, SlidersHorizontalIcon } from "lucide-react";

import type { ViewStore } from "#/components/view/viewHere.ts";
import { GROUP_WORDS, KIND_WORDS } from "#/components/view/words.ts";

/** How steps like this one are to be seen, for its menu. */
export function viewEntries(
  work: Work,
  { view, change, openFields }: ReturnType<ViewStore["getState"]>,
): ReadonlyArray<MenuEntry> {
  const all: MenuEntry = { label: "View…", icon: SlidersHorizontalIcon, onSelect: () => openFields?.() };
  if (change === undefined) {
    return openFields === undefined ? [] : [all];
  }
  const deed = deedOf(work);
  if (deed === "thinking" || deed === "words" || !isApart(deed)) {
    const group = groupOf(deed);
    const isShown = view[`shows.${group}`];
    return [
      {
        label: `${isShown ? "Fold" : "Show"} ${GROUP_WORDS[group].name.toLowerCase()}`,
        icon: isShown ? EyeOffIcon : EyeIcon,
        onSelect: () => {
          change(`shows.${group}`, !isShown);
        },
      },
      all,
    ];
  }
  const sight = view[`only.${deed}`];
  const entry = (label: string, icon: typeof PinIcon, wanted: "shown" | "folded"): MenuEntry => ({
    label: `${label} ${KIND_WORDS[deed][1]}`,
    icon,
    isChecked: sight === wanted,
    onSelect: () => {
      change(`only.${deed}`, sight === wanted ? "group" : wanted);
    },
  });
  return [entry("Always show", PinIcon, "shown"), entry("Always fold", EyeOffIcon, "folded"), all];
}
