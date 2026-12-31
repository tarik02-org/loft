import type { Session } from "@aperture-browser/session-react";
import { createStore } from "zustand";

import type { BrowserId, TabRef } from "../Browser.ts";
import { seated } from "../client/seating.ts";
import type { Seat } from "../client/seating.ts";

/** How far a connection is. */
export type SeatState =
  | { readonly _tag: "Asking" }
  | { readonly _tag: "Refused"; readonly why: string; readonly isSuspended: boolean; readonly again: () => void }
  | {
      readonly _tag: "Open";
      /** None while the page is offline, and between two connections. */
      readonly session: Session | null;
      readonly reconnect: () => void;
    };
export const ASKING: SeatState = { _tag: "Asking" };

export interface Seating {
  readonly seats: ReadonlyArray<Seat>;
  /** By the keys of the seats. */
  readonly states: ReadonlyMap<number, SeatState>;
}

/** Who watches which tabs. Components claim a connection here, and `Connections` holds them. */
export function makeSeats() {
  const store = createStore<Seating>(() => ({ seats: [], states: new Map() }));
  let keys = 0;
  let isDue = false;
  const claims = new Set<TabRef>();
  const held = new Set<BrowserId>();
  const show = (all: Seating["seats"]) => {
    const seats = all.filter(({ id, isFree }) => !isFree || held.has(id));
    store.setState(({ states }) => ({
      seats,
      states: new Map([...states].filter(([key]) => seats.some((seat) => seat.key === key))),
    }));
  };
  const arrange = () => {
    isDue = false;
    show(seated(store.getState().seats, [...claims], () => (keys += 1)));
  };
  /** Not at once: as a person goes from one tab to the next, the first lets go only after the second has asked. */
  const arrangeSoon = () => {
    if (!isDue) {
      isDue = true;
      window.setTimeout(arrange, 0);
    }
  };
  return {
    store,
    /** Asks for a connection that shows this tab, until what it answers is called. */
    claim: (tab: TabRef) => {
      const claim = { ...tab };
      claims.add(claim);
      arrangeSoon();
      return () => {
        claims.delete(claim);
        arrangeSoon();
      };
    },
    /** Has a connection to this browser stay once nobody looks, until what it answers is called. */
    hold: (id: BrowserId) => {
      held.add(id);
      return () => {
        held.delete(id);
        arrangeSoon();
      };
    },
    /** Lets go of the connections to a browser at which nobody looks. */
    leave: (id: BrowserId) => {
      show(store.getState().seats.filter((seat) => seat.id !== id || !seat.isFree));
    },
    tell: (key: number, state: SeatState) => {
      store.setState(({ states }) => ({ states: new Map(states).set(key, state) }));
    },
  };
}
