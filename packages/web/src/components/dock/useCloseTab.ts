import { useCloseTerminal } from "@loft/client/queries/terminals";
import { FileDraft, fileDraftName } from "@loft/client/files/editing";
import { decodeFileTab, decodePluginTab, decodeTerminalTab } from "@loft/client/tabs/tabParams";
import { changeDraft, draftNow, usePlaceStore } from "@loft/plugin/client/view";
import type { IDockviewPanel } from "dockview-react";

import { useProject } from "#/components/dock/DockContext.tsx";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { noteClosedTabs } from "#/dock/closedTabs.ts";
import { tabOf, usePlugins } from "#/plugins/plugins.ts";

type Closing = Pick<IDockviewPanel, "api" | "params">;

/** The shell of a person that a tab shows, which ends with it. */
export const shellOf = ({ api, params }: Closing) => {
  const terminal = api.component === "terminal" ? decodeTerminalTab(params) : undefined;
  return terminal?.shell === true ? terminal.terminalId : undefined;
};

/**
 * Closes tabs, and with each what belongs to it alone: a person's shell, or what its plugin says. A thread is only out of
 * sight then, and stays in the sidebar.
 */
export function useCloseTab(dock: Arrangement) {
  const { mutate: closeTerminal } = useCloseTerminal();
  const { contributed } = usePlugins();
  const { id: projectId } = useProject();
  const store = usePlaceStore();
  const ask = useAsk();
  const unsavedIn = ({ api, params }: Closing) => {
    const file = api.component === "file" ? decodeFileTab(params) : undefined;
    const draft = file === undefined ? undefined : draftNow(store, fileDraftName(file), FileDraft);
    return file === undefined || draft === undefined ? undefined : { file, draft };
  };
  /** Without a question. They come back together. */
  const closeNow = (tabs: ReadonlyArray<Closing>, forAll?: () => void) => {
    // Before the first one goes, which moves the others.
    const going = new Set(tabs.map(({ api }) => api.id));
    noteClosedTabs(
      store,
      tabs.flatMap((tab) => {
        const { id, component } = tab.api;
        const place = shellOf(tab) === undefined ? dock.placeNow(id, going) : undefined;
        return place === undefined ? [] : [{ id, component, params: tab.params ?? {}, ...place }];
      }),
    );
    for (const tab of tabs) {
      const shell = shellOf(tab);
      const address = tab.api.component === "plugin" ? decodePluginTab(tab.params) : undefined;
      tab.api.close();
      if (forAll !== undefined) {
        forAll();
      } else if (address !== undefined) {
        tabOf(contributed, address)?.onClose(address.params);
      }
      if (shell !== undefined) {
        closeTerminal(shell, { failed: "Couldn't end the terminal. You can still open it from “+”" });
      }
    }
  };
  return {
    isUnsaved: (tab: Closing) => unsavedIn(tab) !== undefined,
    closeNow,
    /**
     * Asks first where a file is not saved. `forAll` closes it for all who are at it, in the place of what its plugin does
     * otherwise.
     */
    closeTab: (tab: Closing, forAll?: () => void) => {
      const unsaved = unsavedIn(tab);
      if (unsaved === undefined) {
        closeNow([tab], forAll);
        return;
      }
      const { file, draft } = unsaved;
      ask({
        kind: "unsaved",
        projectId,
        address: file,
        draft,
        onDone: () => {
          changeDraft(store, fileDraftName(file), FileDraft, () => undefined);
          closeNow([tab]);
        },
      });
    },
  };
}
