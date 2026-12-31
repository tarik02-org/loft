import { useUpdateProject } from "@loft/client/queries/projects";
import { useUpdateThread } from "@loft/client/queries/threads";
import type * as Project from "@loft/domain/Project";
import type { Request } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import { UNSAID } from "@loft/plugin/client/change";
import { useIsSeen } from "@loft/ui/here";
import { useContext, useEffect, useMemo } from "react";

import { PanelContext } from "#/dock/panel.ts";
import { isBack } from "@loft/client/projects/threadList";
import { useNotified } from "@loft/client/thread/useNotified";
import type { Sight } from "@loft/client/thread/useNotified";

/** Tells that a person looks at a thread: its tab is in front, in a window that is too. */
export function useSeen(thread: Thread.Thread, project: Project.Project, requests: ReadonlyArray<Request>) {
  const { id, unread } = thread;
  const panel = useContext(PanelContext);
  const { mutate: updateThread } = useUpdateThread(id);
  const { mutate: updateProject } = useUpdateProject(project.id);
  const isShown = useIsSeen();
  useEffect(() => {
    if (!isShown) {
      return undefined;
    }
    const look = () => {
      if (!document.hasFocus() || panel?.api.isVisible === false) {
        return;
      }
      if (unread) {
        updateThread({ unread: false }, { failed: UNSAID });
      }
      if (isBack(project, Date.now())) {
        updateProject({ snoozedUntil: null }, { failed: UNSAID });
      }
    };
    look();
    window.addEventListener("focus", look);
    const subscription = panel?.api.onDidVisibilityChange(look);
    return () => {
      window.removeEventListener("focus", look);
      subscription?.dispose();
    };
  }, [updateThread, updateProject, panel, unread, project, isShown]);
  // By hand: what hears of it begins anew with another one.
  const sight = useMemo(
    (): Sight => ({
      isShown,
      isThere: () => document.visibilityState === "visible" && panel?.api.isVisible !== false,
      onChange: (heed) => {
        const subscription = panel?.api.onDidVisibilityChange(heed);
        return () => {
          subscription?.dispose();
        };
      },
    }),
    [panel, isShown],
  );
  useNotified(thread, requests, sight);
}
