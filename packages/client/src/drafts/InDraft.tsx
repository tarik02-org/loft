import { useDraftStore } from "@loft/plugin/client/drafts";
import { useEffect, useEffectEvent } from "react";
import type { ReactNode } from "react";

import { leaveThreadDraft, threadDraft } from "#/drafts/threadDrafts.ts";
import type { Begins } from "#/drafts/threadDrafts.ts";
import { useThreadDraft } from "#/drafts/useThreadDrafts.ts";
import { ProjectViews } from "#/views/provided.tsx";

interface InDraftProps extends Begins {
  /** The draft of the thread, also before there is anything in it. */
  readonly id: string;
  /** Called once there is something in the draft, and a row for it on every device. */
  readonly onBegun?: (() => void) | undefined;
  readonly children: ReactNode;
}

/** What is within has the draft of a new thread for its store. */
export function InDraft({ id, at, isBeside, isNewProject, onBegun, children }: InDraftProps) {
  const drafts = useDraftStore();
  const isBegun = useThreadDraft(id) !== undefined;
  const begun = useEffectEvent(() => onBegun?.());
  useEffect(() => {
    if (isBegun) {
      begun();
    }
  }, [isBegun]);
  useEffect(
    () => () => {
      leaveThreadDraft(drafts, id);
    },
    [drafts, id],
  );
  return <ProjectViews store={threadDraft(drafts, id, { at, isBeside, isNewProject })}>{children}</ProjectViews>;
}
