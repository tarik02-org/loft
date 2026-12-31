import { createStore } from "zustand";

// Drafts of threads whose thread is being started now, by their IDs.

export interface Starting {
  readonly title: string;
  /** Whether the thread is there: it has the row then. */
  readonly isStarted: boolean;
}

export const startingHere = createStore<ReadonlyMap<string, Starting>>(() => new Map());

export const setStarting = (id: string, now: Starting | undefined) => {
  const others = [...startingHere.getState()].filter(([other]) => other !== id);
  startingHere.setState(new Map(now === undefined ? others : [...others, [id, now]]), true);
};
