import { createStore } from "zustand";
import type { StoreApi } from "zustand";

import type { Gap, ThreadView } from "#/thread/threadView.ts";
import type { RowOf } from "#/timeline/row.ts";

// The room of what is not read of a thread, between what is.

/** How high the room for one item is, in pixels, until it is known for the thread. */
export const USUAL = 20;
const LEAST = 40;

/** How high the rows of a thread are for each of its items, as far as it is here. */
export function pitchOf({ gaps, turns }: Pick<ThreadView, "gaps" | "turns">, height: number): number {
  const last = turns.at(-1)?.items.at(-1)?.position ?? 0;
  const here = gaps.reduce((sum, { after, upTo }) => sum - (upTo - after), last);
  return here > 0 && height > 0 ? height / here : USUAL;
}

/** How high the rooms are by now, by the IDs of their rows. */
export type Rooms = StoreApi<ReadonlyMap<string, number>>;
export const makeRooms = (): Rooms => createStore<ReadonlyMap<string, number>>(() => new Map());

export const usualHeight = ({ after, upTo }: Gap, pitch: number) => Math.max(LEAST, (upTo - after) * pitch);

/** How many times higher or lower a room gets than what is in it probably is. */
const STRETCH = 2;

/** The heights of these gaps, by the IDs of their rows, so that they fill so much together. */
export function sharedAmong(
  gaps: ReadonlyArray<RowOf<"gap">>,
  height: number,
  pitch: number,
): ReadonlyArray<readonly [string, number]> {
  const usual = gaps.reduce((sum, { gap }) => sum + usualHeight(gap, pitch), 0);
  const times = Math.min(STRETCH, Math.max(1 / STRETCH, height / usual));
  return gaps.map(({ id, gap }) => [id, Math.max(LEAST, usualHeight(gap, pitch) * times)]);
}

type At = "beginning" | "end" | number;

/** What of a gap is wanted by who sees what is between `top` and `bottom`, with as much again around as `near` says. */
export function wantedOf(
  { after, upTo }: Gap,
  room: { readonly top: number; readonly bottom: number },
  { top, bottom, near }: { readonly top: number; readonly bottom: number; readonly near: number },
): At | undefined {
  const isNear = (edge: number) => edge >= top - near && edge <= bottom + near;
  if (isNear(room.bottom)) {
    return "end";
  }
  if (isNear(room.top)) {
    return "beginning";
  }
  const middle = (top + bottom) / 2;
  if (middle < room.top || middle > room.bottom) {
    return undefined;
  }
  const part = (middle - room.top) / (room.bottom - room.top);
  return Math.min(upTo, Math.max(after + 1, Math.round(after + part * (upTo - after))));
}

/**
 * The turns that had only a part here that somebody could read, and are whole now, each time by their first position. The
 * line over such a turn would fold what they read.
 */
export function makeJoined() {
  let parts: ReadonlySet<number> = new Set();
  let last: ReadonlyArray<number> = [];
  let before: ThreadView["turns"] | undefined;
  return (turns: ThreadView["turns"]): ReadonlyArray<number> => {
    if (turns !== before) {
      before = turns;
      const now = new Set(turns.flatMap(({ first, goesOn }) => (goesOn === true ? [first] : [])));
      last = turns.flatMap(({ first }) => (parts.has(first) && !now.has(first) ? [first] : []));
      parts = now;
    }
    return last;
  };
}
