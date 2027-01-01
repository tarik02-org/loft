import { useDraftStore, useOtherOf } from "@loft/plugin/client/drafts";
import { useMemo, useState } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";

import { startingHere } from "#/drafts/starting.ts";
import { THREAD, threadDraftsOf } from "#/drafts/threadDrafts.ts";
import type { BegunThread } from "#/drafts/threadDrafts.ts";

const visible = (one: BegunThread, here?: string) => !one.isStarted && (!one.isEmpty || one.id === here);

/**
 * Those of the threads that somebody has begun and not sent that `is` says, the last one first. One with nothing in it is
 * among them only where the person is at it, as `here` says: another page may have been closed with it.
 */
export const useThreadDrafts = (is: (draft: BegunThread) => boolean, here?: string): ReadonlyArray<BegunThread> =>
  useStore(
    threadDraftsOf(useDraftStore()),
    useShallow((all) => all.filter((one) => visible(one, here) && is(one))),
  );

type Group = ReadonlyArray<BegunThread>;
const NONE: Group = [];
const NO_BEGUN: ReadonlySet<string | null> = new Set();

function makeGroups() {
  let previous = new Map<string | null, Array<BegunThread>>();
  return (all: Group, projects: ReadonlySet<string>, here?: string) => {
    const begun = new Set<string | null>();
    const groups = new Map<string | null, Array<BegunThread>>();
    for (const draft of all) {
      if (!visible(draft, here)) {
        continue;
      }

      const { at } = draft;
      begun.add(at);
      // A draft beside a thread belongs inside its project, unless that project is gone.
      const place = at !== null && projects.has(at) ? at : null;
      if (place !== null && draft.isBeside) {
        continue;
      }

      const group = groups.get(place) ?? [];
      group.push(draft);
      groups.set(place, group);
    }

    for (const [at, group] of groups) {
      const old = previous.get(at);
      if (old !== undefined && old.length === group.length && group.every((draft, index) => draft === old[index])) {
        groups.set(at, old);
      }
    }
    previous = groups;

    const draftsAt = (id: string | null): Group => groups.get(id) ?? NONE;
    return { begun: begun.size === 0 ? NO_BEGUN : begun, atTheTop: draftsAt(null), draftsAt };
  };
}

/** One subscription for the list, including its folded projects. */
export function useDraftsForList(projects: ReadonlyArray<{ readonly id: string }>, here?: string) {
  const all = useStore(threadDraftsOf(useDraftStore()));
  const ids = useMemo(() => new Set(projects.map(({ id }) => id)), [projects]);
  const [group] = useState(makeGroups);
  return useMemo(() => group(all, ids, here), [group, all, ids, here]);
}

/** One of them; nothing before there is something in it. */
export const useThreadDraft = (id: string | undefined): BegunThread | undefined =>
  useStore(threadDraftsOf(useDraftStore()), (all) => all.find((one) => one.id === id));

/** Whether its thread is on its way, until that takes over: what was written meanwhile would go with the draft. */
export const useIsStarting = (id: string): boolean => useStore(startingHere, (all) => all.has(id));

/** What was written of one elsewhere, while neither place knew of the other. */
export const useOtherThread = (id: string) => useOtherOf(THREAD, id);
