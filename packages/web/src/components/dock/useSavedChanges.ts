import { useSaveLayout } from "@loft/client/queries/projects";
import { log } from "@loft/client/telemetry/log";
import type * as Project from "@loft/domain/Project";
import { isServerAway } from "@loft/plugin/client/ask";
import { useIsHere, useIsSeen } from "@loft/ui/here";
import { useEffect, useEffectEvent, useRef } from "react";

import { onLeaving } from "#/connection/leaving.ts";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { onDockChange } from "#/dock/useDock.ts";

const SAVE_AFTER_MILLISECONDS = 300;
const AGAIN_AFTER_MILLISECONDS = 2000;

/**
 * Keeps the arrangement on the server, but not before that has said how it is there: this one may be as this device had it,
 * and another one may have arranged it anew since. What changes in one that is only made ready is kept once it is shown, and
 * not at all if nobody goes there.
 */
export function useSavedChanges(
  dock: Arrangement | undefined,
  {
    projectId,
    isSaid,
    onSave,
  }: {
    readonly projectId: Project.ProjectId;
    readonly isSaid: boolean;
    /** Is told of each before it is saved. */
    readonly onSave: (layout: Project.Arranged) => void;
  },
) {
  const save = useSaveLayout(projectId);
  const isSaidNow = useEffectEvent(() => isSaid);
  const tellSaved = useEffectEvent(onSave);
  const [isHere, isSeen] = [useIsHere(), useIsSeen()];
  /** Whether it was shown until now. */
  const wasSeen = useRef(false);
  useEffect(() => {
    if (dock === undefined || !isHere) {
      return undefined;
    }
    let changed: Project.Arranged | undefined;
    let timer: number | undefined;
    let isOver = false;
    const saveSoon = (wait: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(saveNow, wait);
    };
    const saveNow = () => {
      window.clearTimeout(timer);
      if (changed !== undefined && !(isSaidNow() && wasSeen.current)) {
        if (!isOver) {
          saveSoon(AGAIN_AFTER_MILLISECONDS);
        }
      } else if (changed !== undefined) {
        const layout = changed;
        changed = undefined;
        tellSaved(layout);
        save(layout).catch((error: unknown) => {
          // One that another took the place of meanwhile is no loss.
          if (!isServerAway(error)) {
            log.warn("The layout was not saved", { error });
          }
        });
      }
    };
    const onChange = () => {
      changed = dock.layoutNow();
      saveSoon(SAVE_AFTER_MILLISECONDS);
    };
    const unfollow = onDockChange(dock)(onChange);
    const stop = onLeaving(saveNow);
    return () => {
      unfollow();
      stop();
      isOver = true;
      saveNow();
    };
  }, [dock, save, isHere]);
  // After the one above, which asks for it once more as the project is left.
  useEffect(() => {
    wasSeen.current = isSeen;
    return () => {
      wasSeen.current = false;
    };
  }, [isSeen]);
}
