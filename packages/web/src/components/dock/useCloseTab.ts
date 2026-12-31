import { useCloseTerminal } from "@loft/client/queries/terminals";
import type { DockviewPanelApi } from "dockview-react";
import { FileDraft, fileDraftName } from "@loft/client/files/editing";
import { changeDraft, draftNow, usePlaceStore } from "@loft/plugin/client/view";

import { useProject } from "#/components/dock/DockContext.tsx";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { decodeFileTab, decodePluginTab, decodeTerminalTab } from "@loft/client/tabs/tabParams";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { noteClosedTab } from "#/dock/closedTabs.ts";
import { tabOf, usePlugins } from "#/plugins/plugins.ts";

/**
 * Closes a tab, and with that what belongs to it alone: a person's shell, or what its plugin says. A thread is only out of
 * sight then, and stays in the sidebar. Asks first where a file is not saved. `forAll` closes it for all who are at it, in
 * the place of what its plugin does otherwise.
 */
export function useCloseTab(dock: Arrangement) {
  const { mutate: closeTerminal } = useCloseTerminal();
  const { contributed } = usePlugins();
  const { id: projectId } = useProject();
  const store = usePlaceStore();
  const ask = useAsk();
  const note = ({ id, component }: DockviewPanelApi, params: unknown) => {
    const place = dock.placeNow(id);
    if (place !== undefined) {
      noteClosedTab(store, { id, component, params: params ?? {}, ...place });
    }
  };
  return (api: DockviewPanelApi, params: unknown, forAll?: () => void) => {
    const file = api.component === "file" ? decodeFileTab(params) : undefined;
    const draft = file === undefined ? undefined : draftNow(store, fileDraftName(file), FileDraft);
    if (file !== undefined && draft !== undefined) {
      ask({
        kind: "unsaved",
        projectId,
        address: file,
        draft,
        onDone: () => {
          changeDraft(store, fileDraftName(file), FileDraft, () => undefined);
          note(api, params);
          api.close();
        },
      });
      return;
    }
    const terminal = api.component === "terminal" ? decodeTerminalTab(params) : undefined;
    const address = api.component === "plugin" ? decodePluginTab(params) : undefined;
    // A shell ends with its tab.
    if (terminal?.shell !== true) {
      note(api, params);
    }
    api.close();
    if (forAll !== undefined) {
      forAll();
    } else if (address !== undefined) {
      tabOf(contributed, address)?.onClose(address.params);
    }
    if (terminal?.shell === true) {
      closeTerminal(terminal.terminalId, { failed: "Couldn't end the terminal. You can still open it from “+”" });
    }
  };
}
