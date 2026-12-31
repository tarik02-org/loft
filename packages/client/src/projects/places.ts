import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Struct from "effect/Struct";
import { createStore } from "zustand";

import { everyBranch } from "#/projects/threadList.ts";
import type { Branch, End, Place, Places } from "#/projects/threadList.ts";

// A project or a thread goes down in the list once its work is done, and out of it when it settles. Nobody has pressed
// anything then, so it waits until nobody is at it: no row moves under the pointer, and none goes that a person is in.

const placeOf = ({ isSettled, ending }: Pick<End, "isSettled" | "ending">): Place | undefined =>
  isSettled ? "away" : ending === undefined ? undefined : ending._tag === "Leaving" ? "low" : "told";

/** Where all of these belong, with their threads. */
export const placesOf = (all: ReadonlyArray<Branch>): Places =>
  Object.fromEntries(
    everyBranch(all).flatMap((branch) => {
      const { project, threads, settled, ends } = branch;
      const ofThreads = [...threads, ...settled].flatMap(({ id }) => {
        const end = ends[id];
        return end === undefined ? [] : [[id, end] as const];
      });
      return [[project.id, branch] as const, ...ofThreads].flatMap(([id, end]) => {
        const place = placeOf(end);
        return place === undefined ? [] : [[id, place] as const];
      });
    }),
  );

interface At {
  /** The thread and the project that the person is in, with what that is inside of. */
  readonly here: ReadonlySet<ProjectId | ThreadId>;
  /** Whether they are at the list, and may be about to press a row. */
  readonly isAtList: boolean;
}

function nextPlace(was: Place | undefined, belongs: Place | undefined, isHere: boolean, isAtList: boolean) {
  // One that somebody brings back is there at once.
  if (was === "away" || (!isHere && !isAtList)) {
    return belongs;
  }
  if (isAtList) {
    return was;
  }
  return belongs === "low" || belongs === "away" ? (was === "low" ? "low" : "told") : belongs;
}

/** Where they are drawn next. */
export function nextPlaces(was: Places | undefined, belongs: Places, { here, isAtList }: At): Places {
  if (was === undefined) {
    return belongs;
  }
  const ids = new Set([...Struct.keys(was), ...Struct.keys(belongs)]);
  return Object.fromEntries(
    [...ids].flatMap((id) => {
      const place = nextPlace(was[id], belongs[id], here.has(id), isAtList);
      return place === undefined ? [] : [[id, place]];
    }),
  );
}

interface Shown {
  /** Nothing until the lists are there, and where all is to be drawn anew. */
  readonly places: Places | undefined;
  readonly isAtList: boolean;
}
/** The same for all that lists projects, so that they have them in one order. */
export const shownPlaces = createStore<Shown>(() => ({ places: undefined, isAtList: false }));
