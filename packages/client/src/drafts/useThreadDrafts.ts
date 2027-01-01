import { useDraftStore, useOtherOf } from "@loft/plugin/client/drafts";
import { makeSteady } from "@loft/utils/steady";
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

type Location = Pick<BegunThread, "id" | "at" | "isBeside">;
const NONE: ReadonlyArray<string> = [];
const NO_BEGUN: ReadonlySet<string | null> = new Set();

function groupDrafts(all: ReadonlyArray<Location>, projects: ReadonlySet<string>) {
  const begun = new Set<string | null>();
  const groups = new Map<string | null, string[]>();
  for (const { at, isBeside, id } of all) {
    begun.add(at);
    // A draft beside a thread belongs inside its project, unless that project is gone.
    const place = at !== null && projects.has(at) ? at : null;
    if (place !== null && isBeside) {
      continue;
    }

    const group = groups.get(place) ?? [];
    group.push(id);
    groups.set(place, group);
  }
  const draftsAt = (id: string | null) => groups.get(id) ?? NONE;
  return { begun: begun.size === 0 ? NO_BEGUN : begun, atTheTop: draftsAt(null), draftsAt };
}

/** A title changes as somebody types. Only mounted draft rows need to know about that. */
export function useDraftsForList(projects: ReadonlyArray<{ readonly id: string }>, here?: string) {
  const [steady] = useState(makeSteady<ReadonlyArray<Location>>);
  const all = useStore(threadDraftsOf(useDraftStore()), (drafts) =>
    steady(drafts.filter((one) => visible(one, here)).map(({ id, at, isBeside }) => ({ id, at, isBeside }))),
  );
  return useMemo(() => groupDrafts(all, new Set(projects.map(({ id }) => id))), [projects, all]);
}

const draftsById = new WeakMap<ReadonlyArray<BegunThread>, ReadonlyMap<string, BegunThread>>();
function draftIn(all: ReadonlyArray<BegunThread>, id: string | undefined) {
  if (id === undefined) {
    return undefined;
  }
  let index = draftsById.get(all);
  if (index === undefined) {
    index = new Map(all.map((one) => [one.id, one]));
    draftsById.set(all, index);
  }
  return index.get(id);
}

export const useHasThreadDraft = (id: string | undefined) =>
  useStore(threadDraftsOf(useDraftStore()), (all) => draftIn(all, id) !== undefined);

/** One of them; nothing before there is something in it. */
export const useThreadDraft = (id: string | undefined): BegunThread | undefined =>
  useStore(threadDraftsOf(useDraftStore()), (all) => draftIn(all, id));

/** Whether its thread is on its way, until that takes over: what was written meanwhile would go with the draft. */
export const useIsStarting = (id: string): boolean => useStore(startingHere, (all) => all.has(id));

/** What was written of one elsewhere, while neither place knew of the other. */
export const useOtherThread = (id: string) => useOtherOf(THREAD, id);
