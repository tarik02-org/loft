import { createStore, useStore } from "zustand";
import type { StoreApi } from "zustand";

/**
 * What somebody is to be led to, by the name of what shows it. It waits here until that is on the page and has shown it,
 * as the press that asked for it may only just open the tab.
 */
export interface Wanted<Name extends string, What extends object> {
  /** The same again is another one: to ask for it twice leads there twice. */
  readonly want: (name: Name, what: What) => void;
  /** It was shown, or is not to be. A newer one than the one that is said stays. */
  readonly done: (name: Name, what?: What) => void;
  readonly get: (name: Name) => What | undefined;
  readonly store: StoreApi<ReadonlyMap<Name, What>>;
}

/** How long something stays marked that somebody was led to. `--animate-led-here` in `theme.css` takes as long. */
export const MARKED_MILLISECONDS = 3000;

export function makeWanted<Name extends string, What extends object>(): Wanted<Name, What> {
  const store = createStore<ReadonlyMap<Name, What>>(() => new Map());
  const get = (name: Name) => store.getState().get(name);
  return {
    want: (name, what) => {
      store.setState((all) => new Map([...all, [name, { ...what }]]), true);
    },
    done: (name, what = get(name)) => {
      if (what !== undefined && get(name) === what) {
        store.setState((all) => new Map([...all].filter(([other]) => other !== name)), true);
      }
    },
    get,
    store,
  };
}

export const useWanted = <Name extends string, What extends object>(
  { store }: Wanted<Name, What>,
  name: Name,
): What | undefined => useStore(store, (all) => all.get(name));
