import { STEPS } from "@loft/ui/stepAlong";
import { useEffect, useEffectEvent, useState } from "react";
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

import type { Several } from "../client/several.ts";

// How several rows of a list are chosen beside a press on each: with the keys, and by pulling over them from a checkbox.

const ROW = "[data-setting]";
const keyOf = (row: Element | null | undefined) => row?.getAttribute("data-setting") ?? undefined;

/** How near an edge of what scrolls it goes on by itself, and how far in a second right at that edge. */
const EDGE = 56;
const SPEED = 1200;

const scrollerOf = (list: Element): Element => list.closest("[data-anchored-scroll]") ?? document.documentElement;

/** Where its rows are seen, which is above the bar of what can be done to them. */
const seenIn = (scroller: Element) => {
  const { top, bottom } = scroller.getBoundingClientRect();
  const bar = scroller.querySelector("[data-list-actions]")?.getBoundingClientRect().top ?? bottom;
  return { top, bottom: Math.min(bottom, bar) };
};

/** From -1 to 1: how near `y` is to the upper or the lower edge. */
const nearEdge = (y: number, { top, bottom }: ReturnType<typeof seenIn>): number =>
  y < top + EDGE
    ? -Math.min(1, (top + EDGE - y) / EDGE)
    : y > bottom - EDGE
      ? Math.min(1, (y - bottom + EDGE) / EDGE)
      : 0;

interface Pressed {
  readonly list: HTMLElement;
  readonly from: Element;
  readonly pointerId: number;
}

interface PullOptions extends Pressed {
  /** The row that the pointer is at now. Told each time it is another one. */
  readonly onRow: (row: Element) => void;
  readonly onEnd: (isTakenBack: boolean) => void;
}

/** Follows a pointer that was pressed on a checkbox, until it is let go. */
function pullFrom({ list, from, pointerId, onRow, onEnd }: PullOptions): () => void {
  const listening = new AbortController();
  const { signal } = listening;
  const scroller = scrollerOf(list);
  let pointer: number | undefined;
  let last = from;
  let hasBegun = false;
  let frame = 0;
  let before = 0;

  const rowAt = (y: number): Element => {
    const rows = [...list.querySelectorAll(ROW)].filter((row) => row.querySelector("[role=checkbox]") !== null);
    const { top, bottom } = seenIn(scroller);
    const line = Math.max(top, Math.min(y, bottom));
    return rows.findLast((row) => row.getBoundingClientRect().top <= line) ?? rows[0] ?? from;
  };
  const follow = () => {
    if (pointer === undefined) {
      return;
    }
    const row = rowAt(pointer);
    if (!hasBegun && row === from) {
      return;
    }
    hasBegun = true;
    if (row !== last) {
      last = row;
      onRow(row);
    }
  };
  const goOn = (now: number) => {
    frame = window.requestAnimationFrame(goOn);
    const part = pointer === undefined || !hasBegun ? 0 : nearEdge(pointer, seenIn(scroller));
    if (part !== 0 && before !== 0) {
      scroller.scrollTop += (part * SPEED * Math.min(now - before, 50)) / 1000;
      follow();
    }
    before = now;
  };
  const end = (isTakenBack: boolean) => {
    window.cancelAnimationFrame(frame);
    listening.abort();
    onEnd(isTakenBack);
    if (!hasBegun) {
      return;
    }
    // The browser tells of a press too where the pointer comes back to where it began.
    const spare = new AbortController();
    window.addEventListener("click", (event) => event.stopPropagation(), { capture: true, signal: spare.signal });
    window.setTimeout(() => {
      spare.abort();
    });
  };
  const ofThis = (then: (event: PointerEvent) => void) => (event: PointerEvent) => {
    if (event.pointerId === pointerId) {
      then(event);
    }
  };

  window.addEventListener(
    "pointermove",
    ofThis((event) => {
      // Let go where nobody has told of it.
      if (event.buttons === 0) {
        end(false);
        return;
      }
      pointer = event.clientY;
      follow();
    }),
    { signal },
  );
  window.addEventListener(
    "pointerup",
    ofThis(() => end(false)),
    { signal },
  );
  window.addEventListener(
    "pointercancel",
    ofThis(() => end(false)),
    { signal },
  );
  window.addEventListener("blur", () => end(false), { signal });
  window.addEventListener("selectstart", (event) => event.preventDefault(), { signal });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && hasBegun) {
        event.preventDefault();
        event.stopPropagation();
        end(true);
      }
    },
    { capture: true, signal },
  );
  // So that it is heard of also outside of the window.
  from.querySelector("[role=checkbox]")?.setPointerCapture(pointerId);
  frame = window.requestAnimationFrame(goOn);
  return () => {
    window.cancelAnimationFrame(frame);
    listening.abort();
  };
}

/**
 * On what has the rows of a list where several can be chosen. `STEPS`, where Shift chooses too, and a pull from a checkbox
 * takes all rows on its way. A row has Space itself.
 */
export function useChoosing<Id>(several: Several<Id>, idOf: (raw: string) => Id | undefined) {
  const [pressed, setPressed] = useState<Pressed>();

  const idAt = (row: Element | null | undefined) => {
    const raw = keyOf(row);
    return raw === undefined ? undefined : idOf(raw);
  };
  const rowAt = (element: EventTarget | null) => idAt(element instanceof Element ? element.closest(ROW) : undefined);

  // The list is drawn many times while this goes on, and the latest is to be known.
  const onRow = useEffectEvent((row: Element) => {
    const [from, to] = [idAt(pressed?.from), idAt(row)];
    if (from !== undefined && to !== undefined) {
      several.pull({ from, to });
    }
  });
  const onEnd = useEffectEvent((isTakenBack: boolean) => {
    setPressed(undefined);
    several.endPull({ isTakenBack });
  });
  useEffect(() => (pressed === undefined ? undefined : pullFrom({ ...pressed, onRow, onEnd })), [pressed]);

  return {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      const { target, button, pointerId, pointerType } = event;
      const box = target instanceof Element ? target.closest("[role=checkbox]") : null;
      const row = box?.closest(ROW) ?? null;
      const isReady = pointerType !== "touch" || several.ids.size > 0;
      if (button === 0 && isReady && row !== null) {
        setPressed({ list: event.currentTarget, from: row, pointerId });
      }
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const from = rowAt(event.target);
      if (from === undefined || event.nativeEvent.isComposing) {
        STEPS.onKeyDown(event);
        return;
      }
      const { key, shiftKey, ctrlKey, metaKey } = event;
      if (key === "a" && (ctrlKey || metaKey)) {
        event.preventDefault();
        several.all();
      } else if (key === "Escape" && several.ids.size > 0) {
        event.preventDefault();
        event.stopPropagation();
        several.none();
      } else {
        STEPS.onKeyDown(event);
        const to = rowAt(document.activeElement);
        if (shiftKey && key.startsWith("Arrow") && to !== undefined && to !== from) {
          several.add(from);
          several.reachTo(to);
        }
      }
    },
  };
}
