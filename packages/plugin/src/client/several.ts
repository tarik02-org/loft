import { useState } from "react";

/** Those that are chosen in a list, by their IDs. */
interface Chosen<Id> {
  readonly ids: ReadonlySet<Id>;
  /** Where a range begins, and what was chosen as that did. */
  readonly from: Id | undefined;
  readonly before: ReadonlySet<Id>;
  /** What was chosen as a pull began, for as long as that goes on. */
  readonly beforePull?: Chosen<Id>;
}

export const NONE_CHOSEN: Chosen<never> = { ids: new Set(), from: undefined, before: new Set() };

export function turned<Id>({ ids }: Chosen<Id>, id: Id): Chosen<Id> {
  const next = new Set(ids);
  if (!next.delete(id)) {
    next.add(id);
  }
  return { ids: next, from: id, before: next };
}

/** With all from where the range begins to this one. Going back makes the range shorter. */
export function reachedTo<Id>(chosen: Chosen<Id>, shown: ReadonlyArray<Id>, id: Id): Chosen<Id> {
  const from = chosen.from === undefined ? -1 : shown.indexOf(chosen.from);
  const to = shown.indexOf(id);
  if (from === -1) {
    return { ids: new Set([...chosen.ids, id]), from: id, before: chosen.ids };
  }
  const range = shown.slice(Math.min(from, to), Math.max(from, to) + 1);
  return { ...chosen, ids: new Set([...chosen.before, ...range]) };
}

export interface Pull<Id> {
  readonly from: Id;
  readonly to: Id;
}

/** With all that a pull from one row to another has passed, and without these where it began at a chosen one. */
export function pulled<Id>(chosen: Chosen<Id>, shown: ReadonlyArray<Id>, { from, to }: Pull<Id>): Chosen<Id> {
  const beforePull = chosen.beforePull ?? chosen;
  const ends = [shown.indexOf(from), shown.indexOf(to)];
  if (ends.includes(-1)) {
    return chosen;
  }
  const range = new Set(shown.slice(Math.min(...ends), Math.max(...ends) + 1));
  const ids = beforePull.ids.has(from)
    ? new Set([...beforePull.ids].filter((id) => !range.has(id)))
    : new Set([...beforePull.ids, ...range]);
  return { ids, from: to, before: ids, beforePull };
}

/** Without what is not shown any more; the same if all is. */
export function stillShown<Id>(chosen: Chosen<Id>, shown: ReadonlyArray<Id>): Chosen<Id> {
  const known = new Set(shown);
  return [...chosen.ids, ...chosen.before].every((id) => known.has(id))
    ? chosen
    : {
        ...chosen,
        ids: new Set([...chosen.ids].filter((id) => known.has(id))),
        before: new Set([...chosen.before].filter((id) => known.has(id))),
      };
}

/**
 * Choosing several of what a list shows. One that is not shown any more is let go, and not chosen as it comes back. Where
 * a list has more than it draws, `drawnWith` says which are drawn once these are chosen: a range goes over those alone.
 */
export function useSeveral<Id>(shown: ReadonlyArray<Id>, drawnWith?: (chosen: ReadonlySet<Id>) => ReadonlyArray<Id>) {
  const [kept, setKept] = useState<Chosen<Id>>(NONE_CHOSEN);
  const chosen = stillShown(kept, shown);
  if (chosen !== kept) {
    setKept(chosen);
  }
  const drawn = (ids: ReadonlySet<Id>) => drawnWith?.(ids) ?? shown;

  return {
    ids: chosen.ids,
    isAll: chosen.ids.size === shown.length,
    /** Chooses one or leaves it, and a range begins there. */
    turn: (id: Id) => {
      setKept((now) => turned(now, id));
    },
    add: (id: Id) => {
      setKept((now) => (now.ids.has(id) ? now : turned(now, id)));
    },
    reachTo: (id: Id) => {
      setKept((now) => reachedTo(now, drawn(now.ids), id));
    },
    pull: (way: Pull<Id>) => {
      setKept((now) => pulled(now, drawn((now.beforePull ?? now).ids), way));
    },
    endPull: ({ isTakenBack }: { readonly isTakenBack: boolean }) => {
      setKept(({ beforePull, ...now }) => (isTakenBack && beforePull !== undefined ? beforePull : now));
    },
    /** All there are, also those that are not drawn yet. */
    all: () => {
      setKept({ ...NONE_CHOSEN, ids: new Set(shown), before: new Set(shown) });
    },
    none: () => {
      setKept(NONE_CHOSEN);
    },
  };
}
export type Several<Id> = ReturnType<typeof useSeveral<Id>>;
