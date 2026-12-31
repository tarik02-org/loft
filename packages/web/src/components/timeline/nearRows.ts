import type * as Thread from "@loft/domain/Thread";
import { createStore } from "zustand";
import type { StoreApi } from "zustand";

import type { Row } from "@loft/client/timeline/row";

// Only rows that are near what is in sight have something in them. The others are as high as they probably are, so that
// a long thread opens and scrolls as a short one, and every row can still be found on the page by its `data-anchor`.
// One that is far away again gives its place back, as high as it was: with thousands of them each step takes longer.

/** How many heights of what is in sight are near, above and below. */
export const NEAR = 1.5;
/** From so many on the rest of long answers is read: they are shown whole, so it has to be here before they are seen. */
export const SOON = 10;
/** From so many on a row is let go. */
const FAR = 10;
/** So many are let go at once, and not one with each step. */
const TOGETHER = 40;

export interface NearRows {
  /** Answers whether there were others among them. */
  readonly add: (ids: ReadonlyArray<string>) => boolean;
  /** With how high each of them was. */
  readonly letGo: (heights: ReadonlyMap<string, number>) => void;
  /** The rows that were near: those that are filled, and of the others how high they were. */
  readonly store: StoreApi<ReadonlyMap<string, "filled" | number>>;
}

export function makeNearRows(): NearRows {
  const store = createStore<ReadonlyMap<string, "filled" | number>>(() => new Map());
  return {
    add: (ids) => {
      const near = store.getState();
      const others = ids.filter((id) => near.get(id) !== "filled");
      if (others.length > 0) {
        store.setState(new Map([...near, ...others.map((id) => [id, "filled"] as const)]), true);
      }
      return others.length > 0;
    },
    letGo: (heights) => {
      store.setState(new Map([...store.getState(), ...heights]), true);
    },
    store,
  };
}

/** What would be lost with a row: what waits for an answer, what somebody has written or plays there, and the keyboard. */
const HELD = "form, input:enabled, textarea, select, [contenteditable], iframe, video, audio";

/** Which rows can be let go, and how high they are. While something is selected it is none: it may go over them. */
export function farRows(content: Element, top: number, bottom: number): ReadonlyMap<string, number> {
  const far = new Map<string, number>();
  if (document.getSelection()?.isCollapsed === false) {
    return far;
  }
  const room = FAR * (bottom - top);
  for (const row of content.querySelectorAll<HTMLElement>(`.${ROW}:not([data-partial])`)) {
    const place = row.getBoundingClientRect();
    const isFar = place.bottom < top - room || place.top > bottom + room;
    if (isFar && !row.contains(document.activeElement) && row.querySelector(HELD) === null) {
      far.set(row.dataset["anchor"] ?? "", place.height);
    }
  }
  return far.size < TOGETHER ? new Map() : far;
}

/** What each element of a row has, wherever it is folded into. */
export const ROW = "timeline-row";

/** The rows from an edge to another, which are in order: a few are measured by halving, and then those between. */
export function rowsBetween(rows: ReadonlyArray<Element>, top: number, bottom: number): ReadonlyArray<Element> {
  let [low, high] = [0, rows.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((rows[middle]?.getBoundingClientRect().bottom ?? 0) < top) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const end = rows.findIndex((row, index) => index >= low && row.getBoundingClientRect().top > bottom);
  return rows.slice(low, end === -1 ? undefined : end);
}

/** The same for rows that are in no order: each is measured. */
export const rowsAmong = (rows: ReadonlyArray<Element>, top: number, bottom: number): ReadonlyArray<Element> =>
  rows.filter((row) => {
    const place = row.getBoundingClientRect();
    return place.bottom >= top && place.top <= bottom;
  });

const LINE = 23;
const linesOf = (text: string, width: number) =>
  text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / width)), 0);

/** How many times longer a text is than what there is of it here. */
const timesLonger = (item: Thread.ItemHead | undefined, text: string) =>
  Math.max(1, (item?.parts.find(({ path }) => path === "/text")?.size ?? 0) / Math.max(1, text.length));

/** Roughly how high a row is, in pixels, with all of its text. */
export function probableHeight(row: Row): number {
  switch (row.kind) {
    case "user":
      return (
        Math.min(190, linesOf(row.text, 75) * LINE) +
        (row.files.length + row.captures.length > 0 ? 72 : 0) +
        row.lineComments.length * 84 +
        (row.folders.length > 0 ? 56 : 0) +
        (row.credentials.length > 0 ? 36 : 0) +
        64
      );
    case "assistant":
      return linesOf(row.text, 100) * timesLonger(row.item, row.text) * LINE + (row.final ? 54 : 16);
    case "turn-fold":
    case "working":
      return 43;
    case "work-group":
      return Math.min(288, row.works.length * 28) + 4;
    case "subagents":
      return Math.min(3, row.subagents.length) * 28 + 8;
    case "request":
      return 160;
    case "answered":
      return row.ask._tag === "Questions" && row.answer._tag === "Said" ? row.ask.questions.length * 64 + 40 : 36;
    case "files":
      return 80;
    case "changed":
      return row.files.length * 28 + 24;
    case "cards":
      return row.cards.reduce((height, { credentials }) => height + credentials.length * 88 + 16, 0);
    case "error":
      return 64;
    case "thinking":
    case "work":
    case "work-live":
    case "work-toggle":
    case "report":
    case "woken":
    case "plugin":
    case "news":
    case "told":
    case "took":
    case "note":
    case "interrupted":
    case "gap":
    case "handover":
      return 36;
  }
}
