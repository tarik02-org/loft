import type * as Terminal from "@loft/domain/Terminal";
import type { ThreadId } from "@loft/domain/Thread";
import { addedTo } from "@loft/plugin/host/contributed";
import { FolderChanges } from "@loft/plugin/web/FolderChanges";
import { useContext } from "react";

import { showContext, showFiles, showPluginTab, showTerminal } from "#/dock/opening.ts";
import { DockContext, useProject } from "#/components/dock/DockContext.tsx";
import { useOpenThread } from "#/components/dock/mentionOpening.tsx";
import { usePlugins } from "#/plugins/plugins.ts";

/**
 * Opens what a thread has to do with, beside it. Nothing here goes by what changes in the thread or in others, so all
 * rows of a conversation can hold it and are not drawn again for it.
 */
export function useThreadOpening(threadId: ThreadId) {
  const dock = useContext(DockContext);
  if (dock === undefined) {
    throw new Error("Threads are shown only in a dock");
  }
  const { id: projectId } = useProject();
  const { contributed } = usePlugins();
  const changesTab = addedTo(contributed, FolderChanges)[0]?.thing.tab;

  return {
    openThread: useOpenThread({ dock, projectId }),
    openTerminal: (terminal: Terminal.Terminal) => {
      showTerminal(dock, terminal);
    },
    openFiles: () => {
      showFiles(dock);
    },
    openChanges:
      changesTab === undefined
        ? undefined
        : () => {
            showPluginTab(dock, changesTab);
          },
    openContext: () => {
      showContext(dock, threadId);
    },
  };
}
