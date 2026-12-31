import { useDraftStore, useOtherOf } from "@loft/plugin/client/drafts";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";

import { startingHere } from "#/drafts/starting.ts";
import { THREAD, threadDraftsOf } from "#/drafts/threadDrafts.ts";
import type { BegunThread } from "#/drafts/threadDrafts.ts";

/**
 * Those of the threads that somebody has begun and not sent that `is` says, the last one first. One with nothing in it is
 * among them only where the person is at it, as `here` says: another page may have been closed with it.
 */
export const useThreadDrafts = (is: (draft: BegunThread) => boolean, here?: string): ReadonlyArray<BegunThread> =>
  useStore(
    threadDraftsOf(useDraftStore()),
    useShallow((all) => all.filter((one) => !one.isStarted && (!one.isEmpty || one.id === here) && is(one))),
  );

/** One of them; nothing before there is something in it. */
export const useThreadDraft = (id: string | undefined): BegunThread | undefined =>
  useStore(threadDraftsOf(useDraftStore()), (all) => all.find((one) => one.id === id));

/** Whether its thread is on its way, until that takes over: what was written meanwhile would go with the draft. */
export const useIsStarting = (id: string): boolean => useStore(startingHere, (all) => all.has(id));

/** What was written of one elsewhere, while neither place knew of the other. */
export const useOtherThread = (id: string) => useOtherOf(THREAD, id);
