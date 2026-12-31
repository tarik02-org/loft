import { useState } from "react";
import type { RefCallback } from "react";

import { motionOf } from "#/motion/foldMotion.ts";
import { isCalm } from "#/page/appearance.ts";

// A title with two places: a large one on a page that scrolls, and a small one in the bar above it. It is one thing that
// goes from the one to the other, with the page as it scrolls, and by itself when the page comes or goes. Of a title in
// several lines the first one goes, and those below it fade.

/** Of what is drawn in the bar, where it is on the page: in pixels, from its place in the bar. */
export interface Way {
  readonly x: number;
  readonly y: number;
  /** The same while nothing is scrolled. */
  readonly first: number;
  /** How much larger it is on the page. */
  readonly scale: number;
  /** How wide its first line is on the page, and how wide it may be in the bar. */
  readonly line: number;
  readonly room: number;
}

interface Drawn {
  readonly transform: string;
  /** Before it is scaled; none where the bar says it. */
  readonly width: number | undefined;
  /** Who shows the first line: the page, the bar, or the bar on the way. */
  readonly by: "page" | "way" | "bar";
  /** How well the lines below the first one are seen. */
  readonly below: number;
}

const IN_BAR: Drawn = { transform: "none", width: undefined, by: "bar", below: 0 };

/** How a title is drawn that goes up with its page until it is in the bar. */
export function drawnOn({ x, y, first, scale, line, room }: Way): Drawn {
  if (y <= 0 || first <= 0) {
    return IN_BAR;
  }
  const progress = Math.max(0, 1 - y / first);
  const between = (from: number, to: number) => from + (to - from) * progress;
  return {
    transform: `translate(${between(x, 0)}px, ${y}px) scale(${between(scale, 1)})`,
    // One more, as a part of a pixel would cut it.
    width: between(line / scale + 1, room),
    by: progress > 0 ? "way" : "page",
    below: Math.max(0, 1 - progress * 2),
  };
}

/** A little longer than what folds, as it goes further. */
const LONGER = 1.5;

function wordsIn(slot: HTMLElement): HTMLElement | undefined {
  const words = slot.firstElementChild;
  return words instanceof HTMLElement ? words : undefined;
}

/** The first line of what is written there. */
function lettersOf(element: HTMLElement): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getClientRects()[0] ?? element.getBoundingClientRect();
}

const sizeOf = (element: HTMLElement) => Number.parseFloat(getComputedStyle(element).fontSize);

function wayOf(slot: HTMLElement, words: HTMLElement, large: HTMLElement): Way {
  const [from, letters, drawn] = [slot.getBoundingClientRect(), lettersOf(large), words.getBoundingClientRect()];
  const scale = sizeOf(large) / sizeOf(words);
  // Lines are put on whole pixels, so their letters are not in the same place in both.
  const above = (lettersOf(words).top - drawn.top) * (words.offsetHeight / drawn.height);
  const y = letters.top - above * scale - from.top;
  return {
    x: letters.left - from.left,
    y,
    first: y + (large.closest("[data-anchored-scroll]")?.scrollTop ?? 0),
    scale,
    line: letters.width,
    room: slot.clientWidth,
  };
}

/** Leaves the first line out, which is on its way. */
const belowFirst = (large: HTMLElement) => `inset(${getComputedStyle(large).lineHeight} 0 0 0)`;

function makeMovingTitle() {
  let bar: HTMLElement | null = null;
  let page: HTMLElement | null = null;
  /** Whether it had a place on a page as it was drawn last. */
  let hadPage: boolean | undefined;
  let moving: ReadonlyArray<Animation> = [];

  function draw() {
    const words = bar === null ? undefined : wordsIn(bar);
    // A tab in the back has no sizes.
    if (bar === null || words === undefined || bar.clientWidth === 0) {
      return;
    }
    const far = page === null ? IN_BAR : drawnOn(wayOf(bar, words, page));
    // Who wants nothing to move has it in one place or in the other.
    const { transform, width, by, below } = isCalm() && far.by === "way" ? { ...far, by: "page", below: 1 } : far;
    Object.assign(words.style, {
      transform,
      width: width === undefined ? "" : `${width}px`,
      flexShrink: width === undefined ? "" : "0",
      opacity: by === "page" ? "0" : "1",
      pointerEvents: by === "bar" ? "" : "none",
    });
    words.ariaHidden = by === "bar" ? null : "true";
    if (page !== null) {
      page.style.opacity = String(below);
      page.style.clipPath = by === "page" ? "" : belowFirst(page);
    }
    hadPage = page !== null;
  }

  /** Draws it where it is now, and has it go there if its page has come or gone. */
  function follow() {
    const words = bar === null ? undefined : wordsIn(bar);
    if (words === undefined || hadPage === undefined || hadPage === (page !== null) || isCalm()) {
      draw();
      return;
    }
    const { transform } = getComputedStyle(words);
    const width = `${words.offsetWidth}px`;
    for (const one of moving) {
      one.cancel();
    }
    draw();
    const { duration, easing } = motionOf(words);
    const timing = { duration: duration * LONGER, easing };
    moving = [
      // Where it ends may still scroll, so only its beginning is said.
      words.animate({ transform: [transform], offset: [0] }, timing),
      words.animate({ width: [width, `${words.offsetWidth}px`], flexShrink: ["0", "0"], opacity: ["1", "1"] }, timing),
    ];
    if (page !== null) {
      const clipPath = belowFirst(page);
      moving = [
        ...moving,
        page.animate({ opacity: ["0"], offset: [0] }, timing),
        page.animate({ clipPath: [clipPath, clipPath] }, timing),
      ];
    }
  }

  const observer = () => new ResizeObserver(draw);
  const barRef: RefCallback<HTMLElement> = (element) => {
    if (element === null) {
      return undefined;
    }
    bar = element;
    const sizes = observer();
    sizes.observe(element);
    return () => {
      sizes.disconnect();
      bar = null;
      hadPage = undefined;
    };
  };
  const pageRef: RefCallback<HTMLElement> = (element) => {
    if (element === null) {
      return undefined;
    }
    page = element;
    const sizes = observer();
    sizes.observe(element);
    const scroller = element.closest("[data-anchored-scroll]");
    scroller?.addEventListener("scroll", draw, { passive: true });
    // By then the page is where it was scrolled to, and nobody has seen it yet.
    window.queueMicrotask(follow);
    return () => {
      sizes.disconnect();
      scroller?.removeEventListener("scroll", draw);
      page = null;
      window.queueMicrotask(follow);
    };
  };
  return { barRef, pageRef };
}

/**
 * For a title in a bar and on the page below it, which has to be in an `AnchoredScroll`. `barRef` is for the place in
 * the bar, with the title as its only child, in one line; `pageRef` for the title on the page. Both have the same
 * letters in another size.
 */
export const useMovingTitle = () => useState(makeMovingTitle)[0];
