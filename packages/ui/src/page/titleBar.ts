// A window without a frame of its own: the page goes up to the edge, and the buttons of the window lie over it. Where
// they are is told by a standard of the web, so this needs to know of no shell, and in a browser there is nothing to do.
// What drags the window is said in `title-bar.css`.

interface WindowControlsOverlay extends EventTarget {
  readonly visible: boolean;
  /** What the buttons leave free, in pixels of the page. */
  readonly getTitlebarAreaRect: () => DOMRect;
}
declare global {
  interface Navigator {
    /** Only of Chromium. */
    readonly windowControlsOverlay?: WindowControlsOverlay;
  }
}

/** On the page, while the buttons lie over it: at which end they are. */
const TITLE_BAR = "data-title-bar";
/** On the page, while something is dragged over it. */
const IS_DRAGGING = "data-is-dragging";

type Edges = Pick<DOMRect, "left" | "top" | "right">;
type Area = Edges & Pick<DOMRect, "bottom">;

/** What is free of the top of a page, between the buttons of the window and one of our own that comes after them. */
export function freeAt(width: number, window: Area | undefined, own: Pick<Area, "right" | "bottom"> | undefined): Area {
  return {
    left: Math.max(window?.left ?? 0, own?.right ?? 0),
    top: 0,
    right: window?.right ?? width,
    bottom: Math.max(window?.bottom ?? 0, own?.bottom ?? 0),
  };
}

/** How much of a row, at its start and at its end, lies under what is not free. */
export function roomFor(row: Edges, free: Area): { readonly start: number; readonly end: number } {
  if (row.top >= free.bottom) {
    return { start: 0, end: 0 };
  }
  return { start: Math.max(0, free.left - row.left), end: Math.max(0, row.right - free.right) };
}

const freeOfWindow = (): DOMRect | undefined => {
  const overlay = navigator.windowControlsOverlay;
  return overlay?.visible === true ? overlay.getTitlebarAreaRect() : undefined;
};

/** At which end the buttons of the window are, where they lie over the page. */
export function endOfButtons(): "start" | "end" | undefined {
  const free = freeOfWindow();
  return free === undefined ? undefined : free.left > 0 ? "start" : "end";
}

let own: HTMLElement | undefined;
/**
 * For the `ref` of what the app itself has in the first corner, of which there is one. Rows only need to keep clear of
 * it once they get so far.
 */
export function atStart(element: HTMLDivElement): () => void {
  own = element;
  return () => {
    own = undefined;
  };
}

const freeNow = (): Area => freeAt(window.innerWidth, freeOfWindow(), own?.getBoundingClientRect());

/** Has rows that may be at the top keep clear of what is in its corners: they take `--room-start` and `--room-end`. */
export function leaveRoom(rows: Iterable<HTMLElement>): void {
  const free = freeNow();
  for (const row of rows) {
    const { start, end } = roomFor(row.getBoundingClientRect(), free);
    row.style.setProperty("--room-start", `${start}px`);
    row.style.setProperty("--room-end", `${end}px`);
  }
}

/** Tells when the buttons came, went or moved, until what it answers is called. */
export function onTitleBar(listener: () => void): () => void {
  const overlay = navigator.windowControlsOverlay;
  overlay?.addEventListener("geometrychange", listener);
  return () => {
    overlay?.removeEventListener("geometrychange", listener);
  };
}

/** What a header needs beside them. With less it goes below. */
const LEAST_BESIDE = 260;

/** For the `ref` of a header that is as wide as what it is in. It takes `--room-above` too. */
export function besideButtons(row: HTMLElement): () => void {
  const look = () => {
    const free = freeNow();
    const edges = row.getBoundingClientRect();
    const { start, end } = roomFor(edges, free);
    const isBelow = start + end > 0 && edges.width - start - end < LEAST_BESIDE;
    row.style.setProperty("--room-start", `${isBelow ? 0 : start}px`);
    row.style.setProperty("--room-end", `${isBelow ? 0 : end}px`);
    row.style.setProperty("--room-above", `${isBelow ? free.bottom : 0}px`);
  };
  const observer = new ResizeObserver(look);
  observer.observe(row);
  const unfollow = onTitleBar(look);
  return () => {
    observer.disconnect();
    unfollow();
  };
}

/** Says on the page how high the title bar is, for as long as the page lives. */
export function followTitleBar(): void {
  if (navigator.windowControlsOverlay === undefined) {
    return;
  }
  const page = document.documentElement;
  const look = () => {
    const free = freeOfWindow();
    const end = endOfButtons();
    if (end === undefined) {
      page.removeAttribute(TITLE_BAR);
    } else {
      page.setAttribute(TITLE_BAR, end);
    }
    // Not on the same: what is worn there is the theme's, and nothing else stays.
    document.body.style.setProperty("--title-bar-height", `${free?.bottom ?? 0}px`);
    // Only a Mac has them there.
    document.body.style.setProperty("--title-bar-start", `${free?.left ?? 0}px`);
  };
  look();
  onTitleBar(look);
  // The system takes what is over a title bar for itself, so nothing could be dropped there.
  const dragging = (isDragging: boolean) => () => {
    page.toggleAttribute(IS_DRAGGING, isDragging);
  };
  document.addEventListener("dragstart", dragging(true), true);
  // What was dragged may be gone by the end, and nobody hears of that. No pointer moves before it, so one that does is
  // after it.
  for (const end of ["dragend", "drop", "pointermove", "pointerdown"]) {
    document.addEventListener(end, dragging(false), true);
  }
}
