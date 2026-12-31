import type * as Project from "@loft/domain/Project";
import { useIsHere } from "@loft/ui/here";
import { useEffect } from "react";

import { useShells } from "@loft/client/queries/terminals";
import { terminalTabId } from "#/dock/opening.ts";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { decodeTerminalTab } from "@loft/client/tabs/tabParams";

/** Closes the tabs of shells that were closed elsewhere. */
export function useClosedShells(dock: Arrangement | undefined, projectId: Project.ProjectId) {
  const shells = useShells(projectId);
  const isHere = useIsHere();
  useEffect(() => {
    if (dock === undefined || shells === undefined || !isHere) {
      return;
    }
    const open = new Set(shells.map(({ id }) => terminalTabId(id)));
    for (const panel of dock.api.panels) {
      if (panel.api.component === "terminal" && decodeTerminalTab(panel.params).shell && !open.has(panel.id)) {
        dock.api.removePanel(panel);
      }
    }
  }, [dock, shells, isHere]);
}
