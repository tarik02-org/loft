import type { TabAddress } from "@loft/plugin/client/Tab";
import { usePageInSight } from "@loft/ui/usePageInSight";
import { useEffect, useEffectEvent } from "react";

import type { Arrangement } from "#/dock/Arrangement.ts";
import { pluginTabsOf } from "#/dock/opening.ts";
import { useDockEvent } from "#/dock/useDockEvent.ts";
import { decodePluginTab } from "@loft/client/tabs/tabParams";
import { keeping } from "#/plugins/keeping.ts";
import { tabNow } from "#/plugins/plugins.ts";

/** By what a tab is kept, if its kind is kept at all. */
const keyOf = (address: TabAddress): string | undefined => {
  const by = tabNow(address)?.keptBy(address.params);
  return by === undefined ? undefined : `${address.plugin}/${address.tab}/${by}`;
};

/** Has what goes on of a tab be there from when it is first looked at. */
export function useKept(address: TabAddress, isRunning: boolean, shown: boolean) {
  const key = isRunning ? keyOf(address) : undefined;
  const isSeen = usePageInSight() && shown;
  const look = useEffectEvent((as: string) => keeping.look(as, address));
  useEffect(() => (key !== undefined && isSeen ? look(key) : undefined), [key, isSeen]);
}

/** Ends that with the last tab that it is of. Leaving the project closes none. */
export function useKeptUntilClosed(dock: Arrangement | undefined) {
  useDockEvent(dock?.api.onDidRemovePanel, (panel) => {
    const key = panel.api.component === "plugin" ? keyOf(decodePluginTab(panel.params)) : undefined;
    const isLast =
      dock === undefined ||
      !pluginTabsOf(dock)
        .get()
        .some((other) => keyOf(other) === key);
    if (key !== undefined && isLast) {
      keeping.end(key);
    }
  });
}
