import { useState } from "react";

/** Those that are chosen in a list, by their IDs. */
interface Chosen<Id> {
  readonly ids: ReadonlySet<Id>;
  /** Where a range begins, and what was chosen as that did. */
  readonly from: Id | undefined;
  readonly before: ReadonlySet<Id>;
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

/** Choosing several of what a list shows. One that is not shown any more is let go, and not chosen as it comes back. */
export function useSeveral<Id>(shown: ReadonlyArray<Id>) {
  const [kept, setKept] = useState<Chosen<Id>>(NONE_CHOSEN);
  const chosen = stillShown(kept, shown);
  if (chosen !== kept) {
    setKept(chosen);
  }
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
      setKept((now) => reachedTo(now, shown, id));
    },
    all: () => {
      setKept({ ...NONE_CHOSEN, ids: new Set(shown), before: new Set(shown) });
    },
    none: () => {
      setKept(NONE_CHOSEN);
    },
  };
}
export type Several<Id> = ReturnType<typeof useSeveral<Id>>;
