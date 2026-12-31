import type { BrowserId, TabRef } from "../Browser.ts";

/**
 * A connection to a browser. It shows one tab at a time, so a browser has as many as there are tabs of it in sight next
 * to each other: one as a rule, which goes on to the next tab when a person does.
 */
export interface Seat {
  readonly key: number;
  readonly id: BrowserId;
  /** The tab that it shows, or showed last. */
  readonly tab: number;
  /** Whether nobody looks: it stays for who comes back, for as long as the app keeps its browser. */
  readonly isFree: boolean;
}

const isOf =
  ({ id, tab }: TabRef) =>
  (seat: Seat) =>
    seat.id === id && seat.tab === tab;

/** Gives each tab in sight a connection: its own, one that is free, or a new one with the next of `keys`. */
export function seated(
  before: ReadonlyArray<Seat>,
  inSight: ReadonlyArray<TabRef>,
  nextKey: () => number,
): ReadonlyArray<Seat> {
  const seats = before.map((seat) => ({ ...seat, isFree: !inSight.some((tab) => isOf(tab)(seat)) }));
  for (const { id, tab } of inSight.filter((one) => !seats.some(isOf(one)))) {
    const free = seats.findIndex((seat) => seat.id === id && seat.isFree);
    const seat = { key: seats[free]?.key ?? nextKey(), id, tab, isFree: false };
    seats.splice(free === -1 ? seats.length : free, free === -1 ? 0 : 1, seat);
  }
  return seats;
}
