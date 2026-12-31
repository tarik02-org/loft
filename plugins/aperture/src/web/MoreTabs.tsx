import { useOpenTabs, useTabs } from "@loft/plugin/client/Tabs";
import { useStart } from "@loft/plugin/client/start";
import { MenuButton } from "@loft/ui/ContextMenu";
import { Button } from "@loft/ui/button";
import { GlobeIcon, LayersIcon } from "lucide-react";

import { isBlank } from "../Browser.ts";
import { browserAt, isTabRef, shownBy } from "../client/addresses.ts";
import { keyOf } from "../client/following.ts";
import { titleOf } from "../client/pages.ts";
import { useTab } from "./TabContext.ts";
import { usePagesOf } from "./aperture.ts";

/** Beside the address: what else is open in this browser, such as by an agent, and has no tab in Loft. */
export function MoreTabs() {
  const here = useTab();
  const tabs = usePagesOf(here.id) ?? [];
  const { open } = useTabs();
  const start = useStart();
  const shown = new Set(useOpenTabs().map(shownBy).filter(isTabRef).map(keyOf));
  const others = tabs.filter((tab) => tab.isOpen && !isBlank(tab) && !shown.has(keyOf(tab)));
  return others.length === 0 ? null : (
    <MenuButton
      heading="Open in this browser, but not shown here"
      entries={others.map((tab) => ({
        label: titleOf(tab),
        icon: GlobeIcon,
        onSelect: () => {
          start(open(browserAt(tab)));
        },
      }))}
      render={<Button size="xs" variant="ghost-muted" className="shrink-0" aria-label={`${others.length} more tabs`} />}
    >
      <LayersIcon />
      {/* Aperture resets the letters of buttons in it. */}
      <span className="text-xs">{others.length} more</span>
    </MenuButton>
  );
}
