import type { Panels } from "@loft/domain/Panels";
import type { DockviewApi, DockviewGroupPanel } from "dockview-react";
import { createStore } from "zustand";
import type { StoreApi } from "zustand";

import type { Aside } from "@loft/client/tabs/asides";
import type { Kept } from "@loft/client/tabs/keptLayout";
import type { Area, Cover } from "@loft/client/tabs/placement";
import type { Sizes } from "@loft/client/tabs/room";

// What the arrangement has to know and dockview does not: what the person has moved, what is only looked at, and how
// large all was while there was room.

export interface State {
  readonly homes: Kept["homes"];
  readonly areas: Readonly<Record<string, Area>>;
  /** The kinds in each group as `areas` was found out: `areaIn`. */
  readonly holding: Readonly<Record<string, string>>;
  readonly previews: ReadonlySet<string>;
  readonly marked: ReadonlySet<string>;
  readonly waiting: ReadonlySet<string>;
  readonly last: Kept["last"];
  /** Groups, the one that the person was in last before the others. */
  readonly recent: ReadonlyArray<string>;
  /** Tabs, in the same way: closing one leads back to the one before it. */
  readonly visited: ReadonlyArray<string>;
  /** The tab that is maximized. */
  readonly cover: Cover | undefined;
  /** The kinds that do not come up maximized any more. */
  readonly restored: ReadonlySet<string>;
  /** Tabs that were in sight when all was at rest last. */
  readonly seen: ReadonlySet<string>;
  /** Whether there is only ever room for one group, as on a phone. */
  readonly isNarrow: boolean;
  /** What the person has hidden. */
  readonly hidden: ReadonlySet<Aside>;
  /** The group with the buttons for the side and the bottom, of those in sight. */
  readonly corner: string | undefined;
  /** Whether others would be in sight beside the person's group, if nothing were maximized. */
  readonly hasOthers: boolean;
  /** As they were when all had room. */
  readonly sizes: Sizes | undefined;
  /** How the others were before a group came. */
  readonly before: ReadonlyMap<string, Sizes>;
  /** Whether the rule moves something now, and not the person. */
  readonly isRuling: boolean;
}

const FIRST: State = {
  homes: {},
  areas: {},
  holding: {},
  previews: new Set(),
  marked: new Set(),
  waiting: new Set(),
  last: { side: null, bottom: null },
  recent: [],
  visited: [],
  cover: undefined,
  restored: new Set(),
  seen: new Set(),
  isNarrow: false,
  hidden: new Set(),
  corner: undefined,
  hasOthers: false,
  sizes: undefined,
  before: new Map(),
  isRuling: false,
};

/** A dock with what is remembered of it, for those who arrange it. */
export interface Arranging {
  readonly api: DockviewApi;
  readonly panels: () => Panels;
  /** As it is at this moment. While something is done to the tabs, that is ahead of what the store says. */
  readonly state: State;
  readonly set: (part: Partial<State>) => void;
  /** Has the store say what there is now: a tab or its strip may have to be drawn anew. Not halfway through a change. */
  readonly tell: () => void;
  readonly store: StoreApi<State>;
}

export function makeArranging(api: DockviewApi, panels: () => Panels): Arranging {
  const store = createStore<State>(() => FIRST);
  let state = FIRST;
  return {
    api,
    panels,
    get state() {
      return state;
    },
    set: (part) => {
      state = { ...state, ...part };
    },
    tell: () => {
      // Another object, or nobody would hear of what has changed in the dock alone.
      state = { ...state };
      store.setState(state, true);
    },
    store,
  };
}

export const without = (set: ReadonlySet<string>, id: string): ReadonlySet<string> =>
  new Set([...set].filter((one) => one !== id));
export const withOrWithout = (set: ReadonlySet<string>, id: string, isIn: boolean) =>
  isIn ? new Set([...set, id]) : without(set, id);

/** The person has pressed the "+" of a group, or is in it. */
export function enter({ state: { recent }, set }: Arranging, { id }: DockviewGroupPanel) {
  if (recent[0] !== id) {
    set({ recent: [id, ...recent.filter((one) => one !== id)] });
  }
}
