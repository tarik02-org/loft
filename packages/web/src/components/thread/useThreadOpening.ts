import type * as Terminal from "@loft/domain/Terminal";
import type { OpenThread } from "@loft/client/thread/openThread";
import { turnAddress, pathOfChange } from "@loft/client/thread/turnDiff";
import type { ChangedFile } from "@loft/client/timeline/row";
import { useContext } from "react";

import { showContext, showFiles, showTurnDiff, showTerminal } from "#/dock/opening.ts";
import { DockContext, useProject } from "#/components/dock/DockContext.tsx";
import { useOpenThread } from "#/components/dock/mentionOpening.tsx";

/**
 * Opens what a thread has to do with, beside it. Nothing here goes by what changes in the thread or in others, so all
 * rows of a conversation can hold it and are not drawn again for it.
 */
export function useThreadOpening({ threadId, view }: OpenThread) {
  const dock = useContext(DockContext);
  if (dock === undefined) {
    throw new Error("Threads are shown only in a dock");
  }
  const { id: projectId } = useProject();

  return {
    openThread: useOpenThread({ dock, projectId }),
    openTerminal: (terminal: Terminal.Terminal) => {
      showTerminal(dock, terminal);
    },
    openFiles: () => {
      showFiles(dock);
    },
    openChanges: (first: number, file?: ChangedFile) => {
      const turn = view.getState().turns.findLast((one) => one.first === first);
      if (turn !== undefined) {
        showTurnDiff(dock, turnAddress(threadId, turn), file === undefined ? undefined : pathOfChange(file));
      }
    },
    openContext: () => {
      showContext(dock, threadId);
    },
  };
}
