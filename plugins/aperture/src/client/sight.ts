import { createStore } from "zustand";

import type { TabRef } from "../Browser.ts";
import { keyOf } from "./following.ts";
import type { Live } from "./merging.ts";

/** What the connections here see of browsers, a moment before the server knows it. */
export interface Sight {
  /** By the keys of the connections. */
  readonly live: ReadonlyMap<number, Live>;
  /** Tabs that one saw closing, or that a person closed here, by `keyOf`. */
  readonly gone: ReadonlySet<string>;
  /** Tabs in which agents work in a turn that goes on, by `keyOf`. */
  readonly atWork: ReadonlySet<string>;
}

export function makeSight() {
  const store = createStore<Sight>(() => ({ live: new Map(), gone: new Set(), atWork: new Set() }));
  return {
    store,
    /** What a connection sees now; `undefined` once it sees nothing any more. */
    sees: (seat: number, now: Live | undefined) => {
      store.setState((before) => {
        const live = new Map(before.live);
        const gone = new Set(before.gone);
        if (now === undefined) {
          live.delete(seat);
          return { live, gone };
        }
        const there = new Set(now.tabs.map(({ tab }) => tab));
        for (const tab of there) {
          gone.delete(keyOf({ id: now.id, tab }));
        }
        for (const { tab } of before.live.get(seat)?.tabs ?? []) {
          if (!there.has(tab)) {
            gone.add(keyOf({ id: now.id, tab }));
          }
        }
        return { live: live.set(seat, now), gone };
      });
    },
    works: (tabs: ReadonlyArray<TabRef>) => {
      store.setState({ atWork: new Set(tabs.map(keyOf)) });
    },
    /** Whether an agent works in it, or somebody else looks at it. */
    isShared: (which: TabRef): boolean => {
      const { live, atWork } = store.getState();
      return (
        atWork.has(keyOf(which)) ||
        [...live.values()].some(({ id, shared }) => id === which.id && shared.includes(which.tab))
      );
    },
    closes: (which: TabRef) => {
      store.setState(({ gone }) => ({ gone: new Set(gone).add(keyOf(which)) }));
    },
  };
}
