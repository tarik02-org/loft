import type { Moves } from "@loft/client/timeline/wayToSee";
import { isCalm } from "@loft/ui/appearance";
import { holdStill } from "@loft/ui/foldMotion";
import { glideFrom, leftToGlide } from "@loft/ui/glideRow";

export const SCROLLER = "[data-anchored-scroll]";
export const ROW = ".timeline-row";
/** The class of a step in a group. Each goes by itself, and may come out of it or go into it. */
export const STEP = "timeline-step";
const EASE = "cubic-bezier(0.2, 0, 0, 1)";
// All in milliseconds.
const MOVES = 260;
/** What is gone fades first, and then its place closes. */
const FADES = 150;
const CLOSES_AFTER = 90;
/** How long all of it takes at most. */
export const GLIDES = MOVES + CLOSES_AFTER;
/** Nothing stands still for longer. */
const LONGEST = 500;

interface Seen {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
  /** What fades where it was if it is gone: nothing for what was not in sight. */
  readonly copy: HTMLElement | undefined;
}
/** All that goes by itself: each row, or the steps that are in it. */
export const rowsIn = (scroller: Element): ReadonlyArray<HTMLElement> =>
  [...scroller.querySelectorAll<HTMLElement>(`${ROW}, .${STEP}`)].filter(
    (row) => row.querySelector(`.${STEP}`) === null,
  );
/** The box that a step is in, which may show only some of them. */
const boxOf = (row: HTMLElement): Element | null => (row.matches(ROW) ? null : row.closest(SCROLLER));
const nameOf = (row: HTMLElement) => row.dataset["anchor"] ?? "";

interface GlideOptions {
  /** May still scroll before any of it is seen. */
  readonly onThere?: (() => void) | undefined;
  /** Which steps come out of the line that they were, and which become one. */
  readonly lines?: Pick<Moves, "outOf" | "into"> | undefined;
}
/**
 * Has the rows of a conversation go to where a change puts them, instead of being there at once: what stays moves, what
 * is new comes, and what is gone fades where it was, or on its way into the line that it is behind now. `change` has to
 * draw it before it returns.
 */
export function glide(within: HTMLElement, change: () => void, { onThere, lines }: GlideOptions = {}): void {
  const scroller = within.matches(SCROLLER) ? within : within.querySelector<HTMLElement>(SCROLLER);
  const content = scroller?.firstElementChild;
  const frame = scroller?.parentElement;
  if (
    scroller === null ||
    content === null ||
    content === undefined ||
    frame === null ||
    frame === undefined ||
    document.hidden ||
    isCalm() ||
    !scroller.checkVisibility()
  ) {
    change();
    requestAnimationFrame(() => onThere?.());
    return;
  }
  const box = scroller.getBoundingClientRect();
  const before = new Map<string, Seen>();
  for (const row of rowsIn(scroller)) {
    const { top, bottom, left, width, height } = row.getBoundingClientRect();
    const own = boxOf(row)?.getBoundingClientRect() ?? box;
    // Nobody has seen where that was which its own box has cut off.
    if (height > 0 && isAround(box, top, bottom) && (own === box || (bottom > own.top && top < own.bottom))) {
      const copy = bottom > box.top && top < box.bottom ? row.cloneNode(true) : undefined;
      before.set(nameOf(row), { top, left, width, height, copy: copy instanceof HTMLElement ? copy : undefined });
    }
  }
  const goOn = holdStill();
  let isOver = false;
  const land = () => {
    if (!isOver) {
      isOver = true;
      settled.disconnect();
      onThere?.();
      goOn();
      move(scroller, frame, before, lines);
    }
  };
  const settled = new ResizeObserver(land);
  change();
  requestAnimationFrame(() => {
    endTransitions(scroller);
    // Behind all others that hear of it: by then the scroller has put things where they belong.
    settled.observe(content);
  });
  window.setTimeout(land, LONGEST);
}

/** Brings rooms that the style sheet moves to where they go: else they would do so within the glide. */
function endTransitions(scroller: HTMLElement): void {
  for (const animation of scroller.getAnimations({ subtree: true })) {
    if (animation instanceof CSSTransition && animation.transitionProperty.startsWith("padding")) {
      animation.finish();
    }
  }
}

/** Whether something is in sight, or not farther from that than what is in sight is high. */
const isAround = ({ top, bottom, height }: DOMRect, from: number, to: number) =>
  to > top - height && from < bottom + height;

function move(
  scroller: HTMLElement,
  frame: HTMLElement,
  before: ReadonlyMap<string, Seen>,
  lines: GlideOptions["lines"],
): void {
  const box = scroller.getBoundingClientRect();
  // All is measured before any of it is moved.
  const rows = rowsIn(scroller).map((row) => {
    const { top, bottom } = row.getBoundingClientRect();
    const left = leftToGlide(row);
    return { row, name: nameOf(row), top: top - left, bottom: bottom - left };
  });
  /** What gets lower: the rest of it is cut off as what is below comes nearer. */
  const lower = rows.flatMap(({ name, top, bottom }) => {
    const was = before.get(name);
    return was?.copy !== undefined && was.height > bottom - top + 1
      ? [{ ...was, copy: was.copy, to: top, cut: was.height - (bottom - top) }]
      : [];
  });
  const boxes = new Set<Element>();
  const now = new Map(rows.map(({ name, top }) => [name, top]));
  const gone = [...before].flatMap(([name, { top, left, width, copy }]) =>
    now.has(name) || copy === undefined ? [] : [{ top, left, width, copy, to: now.get(lines?.into.get(name) ?? "") }],
  );
  const timing = {
    duration: MOVES,
    // What becomes one line takes its place along.
    delay: gone.every(({ to }) => to !== undefined) ? 0 : CLOSES_AFTER,
    easing: EASE,
    fill: "backwards",
  } as const;
  for (const { row, name, top, bottom } of rows) {
    const was = before.get(name);
    if (!isAround(box, top, bottom)) {
      continue;
    }
    const line = was === undefined ? before.get(lines?.outOf.get(name) ?? "") : undefined;
    if (line !== undefined) {
      glideFrom(row, line.top - top, timing);
      row.animate({ opacity: [0, 0, 1], offset: [0, 0.4, 1] }, { ...timing, easing: "linear" });
    } else if (was === undefined) {
      if (bottom - top > 1) {
        // Once there is room for it.
        row.animate({ opacity: [0, 0, 1], offset: [0, 0.3, 1] }, { ...timing, easing: "linear" });
      }
    } else {
      const more = bottom - top - was.height;
      if (more > 1) {
        // As fast as what is below makes room for it.
        row.animate({ clipPath: [`inset(0 0 ${more}px)`, "inset(0)"] }, timing);
      } else if (more < -1 && was.copy !== undefined) {
        // It comes through the copy of how it was.
        row.animate({ opacity: [0, 1] }, { ...timing, easing: "linear" });
      }
      if (Math.abs(was.top - top) > 1) {
        glideFrom(row, was.top - top, timing);
        const own = boxOf(row);
        if (own !== null) {
          boxes.add(own);
        }
      }
    }
  }
  for (const own of boxes) {
    if (own.scrollHeight <= own.clientHeight + 1) {
      // It is as high already as it will be, and would cut off what is still on its way into it, as would what it is in.
      for (let outer: Element | null = own; outer !== null && !outer.matches(ROW); outer = outer.parentElement) {
        outer.animate({ overflow: ["visible", "visible"], maskImage: ["none", "none"] }, { duration: GLIDES });
      }
    }
  }
  fadeOut(frame, [...gone, ...lower], timing);
}

interface Gone extends Pick<Seen, "top" | "left" | "width"> {
  readonly copy: HTMLElement;
  /** Where the line is that it goes into, if there is one, or where it stands itself. */
  readonly to: number | undefined;
  /** By how much it is lower there, if it only is that. */
  readonly cut?: number;
}
/** Copies of what is gone, over the conversation. */
function fadeOut(frame: HTMLElement, gone: ReadonlyArray<Gone>, timing: KeyframeAnimationOptions): void {
  if (gone.length === 0) {
    return;
  }
  const layer = document.createElement("div");
  layer.inert = true;
  layer.className = "group/timeline pointer-events-none absolute inset-0 z-10 overflow-hidden";
  const { left: fromLeft, top: fromTop } = frame.getBoundingClientRect();
  for (const { top, left, width, copy } of gone) {
    // Nobody is to find it where rows are looked for.
    copy.classList.remove(ROW.slice(1), STEP);
    for (const named of [copy, ...copy.querySelectorAll<HTMLElement>("[data-anchor]")]) {
      delete named.dataset["anchor"];
    }
    Object.assign(copy.style, {
      position: "absolute",
      top: `${top - fromTop}px`,
      left: `${left - fromLeft}px`,
      width: `${width}px`,
    });
  }
  layer.append(...gone.map(({ copy }) => copy));
  frame.append(layer);
  for (const { copy, top, to, cut } of gone) {
    if (to === undefined) {
      copy.animate({ opacity: [1, 0] }, { duration: FADES, easing: "ease-out", fill: "forwards" });
      continue;
    }
    copy.animate({ translate: ["0 0", `0 ${to - top}px`] }, { ...timing, fill: "both" });
    if (cut === undefined) {
      // Before many of them lie over each other.
      copy.animate({ opacity: [1, 0, 0], offset: [0, 0.45, 1] }, { ...timing, easing: "linear", fill: "both" });
    } else {
      copy.animate({ opacity: [1, 0] }, { ...timing, easing: "linear", fill: "both" });
      copy.animate({ clipPath: ["inset(0)", `inset(0 0 ${cut}px)`] }, { ...timing, fill: "both" });
    }
  }
  const all = layer.animate([], GLIDES);
  const end = () => {
    layer.remove();
  };
  all.addEventListener("finish", end);
  all.addEventListener("cancel", end);
}
