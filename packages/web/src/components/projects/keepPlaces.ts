import { byId, lineTo } from "@loft/domain/projectTree";
import * as Equal from "effect/Equal";
import { useEffect } from "react";
import { useStore } from "zustand";

import { nextPlaces, placesOf, shownPlaces } from "@loft/client/projects/places";
import { treesOf } from "@loft/client/projects/threadList";
import type { Whereabouts } from "@loft/client/projects/threadList";
import { useOfWork } from "@loft/client/queries/together";

/** The lists come one after the other: for a moment an agent may seem to rest that is about to go on. */
export const RESTS = 2000;

const enter = () => {
  shownPlaces.setState({ isAtList: true });
};
const leave = () => {
  shownPlaces.setState({ isAtList: false });
};
/** For a list that is used with a pointer: no row of it moves by itself under that. */
export function useAtList() {
  // One that is hidden by a key is left without a word.
  useEffect(() => leave, []);
  return { onPointerEnter: enter, onPointerLeave: leave };
}

/** For a list that fills a phone: all is in its place as somebody comes to it, and stays there while they read. */
export function useIsList() {
  useEffect(() => {
    const come = () => {
      if (!document.hidden) {
        shownPlaces.setState({ places: undefined, isAtList: true });
      }
    };
    come();
    document.addEventListener("visibilitychange", come);
    return () => {
      document.removeEventListener("visibilitychange", come);
      leave();
    };
  }, []);
}

/** Has projects and threads go where they belong once their work is done, as long as nobody is at them. To be there once. */
export function useKeepPlaces({ threadId, projectId }: Whereabouts, now: number) {
  const belongs = useOfWork((lists) => {
    const { open, done } = treesOf({ ...lists, places: undefined }, now);
    return placesOf([...open, ...done]);
  });
  const line = useOfWork(({ projects, threads }) => {
    const thread = threads.find(({ id }) => id === threadId);
    return [
      ...(thread === undefined ? [] : [thread.id]),
      ...lineTo(byId(projects), thread?.projectId ?? projectId ?? null).map(({ id }) => id),
    ];
  });
  const { places, isAtList } = useStore(shownPlaces);
  useEffect(() => {
    const next = nextPlaces(places, belongs, { here: new Set(line), isAtList });
    if (places !== undefined && Equal.equals(places, next)) {
      return undefined;
    }
    const go = () => {
      shownPlaces.setState({ places: next });
    };
    if (places === undefined) {
      go();
      return undefined;
    }
    const timer = window.setTimeout(go, RESTS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [places, belongs, line, isAtList]);
}
