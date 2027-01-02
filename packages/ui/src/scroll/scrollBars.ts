import { scrolledBy, thumbOn } from "#/scroll/thumb.ts";
import type { Scrolled } from "#/scroll/thumb.ts";

// The scrollbars of all that scrolls in the page. They take no room: they lie over what is there, while the pointer is
// over it or somebody scrolls it with the keys. What scrolls is left as it is, and does so by itself. A place in a wrapper,
// as libraries have it, would be one more element in each of a hundred places, and those in the shadow of another element,
// as trees and changes of files are, could not have one.
//
// A bar stands in the layer that what it scrolls is in, so whatever covers that covers it too. A layer is what has
// `isolate`: each popup and dialog, and each tab of the dock. All else is in that of the page.

/** As in the app's `styles.css`: a finger scrolls with the system's bars. */
const OURS = "(hover: hover) and (pointer: fine) and (forced-colors: none)";
/** From the edges of what scrolls. */
const ROOM = 2;
/** What a thumb takes across, with what is around it to get hold of: as in `theme.css`. */
const ACROSS = 10;
/** So long, in milliseconds, it is still there once nobody is over it, and fades for the last part of that. */
const STAYS = 600;
/** So long after a key a scroll is one that somebody wanted to see. */
const BY_KEY = 300;

/**
 * In its layer: over all that scrolls, and under what is there from 40 on, such as the lists of a field. In that of the
 * page, dialogs and popups begin at 50. One pixel large, which tells how large the layer is drawn.
 */
const PLACE = "pointer-events-none absolute top-0 left-0 z-35 size-px";

/**
 * What Base UI lays over the page with a menu, to close that by a press beside it. Nobody sees it, so a bar under it is
 * still there to press. What a dialog lays there is seen, and has a `data-slot`.
 */
const UNSEEN = "[role=presentation][data-base-ui-inert]:not([data-slot])";

const AXES = ["y", "x"] as const;
type Axis = (typeof AXES)[number];

const sizeAlong = (axis: Axis, scroller: Element): Omit<Scrolled, "at"> =>
  axis === "y"
    ? { shown: scroller.clientHeight, whole: scroller.scrollHeight }
    : { shown: scroller.clientWidth, whole: scroller.scrollWidth };

/** Whether there is a bar to show. Some places have none on purpose, by `bars-none`. */
function goesAlong(axis: Axis, scroller: Element): boolean {
  const { shown, whole } = sizeAlong(axis, scroller);
  if (shown === 0 || whole - shown <= 1) {
    return false;
  }
  const style = getComputedStyle(scroller);
  return (
    /auto|scroll/.test(axis === "y" ? style.overflowY : style.overflowX) && style.getPropertyValue("--bars") !== "none"
  );
}

/** Out of a shadow, as the styles of the page do not reach into one. */
function layerOf(element: Element): Element {
  const root = element.getRootNode();
  if (root instanceof ShadowRoot) {
    return layerOf(root.host);
  }
  let layer = element.parentElement;
  while (layer !== null && getComputedStyle(layer).isolation !== "isolate") {
    layer = layer.parentElement;
  }
  // Not the body: a dialog makes all that is in there and not its own deaf to the pointer.
  return layer ?? document.documentElement;
}

interface Edges {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}
/** What is in sight of something that is in others which scroll too. */
const within = (inner: Edges, outer: Edges): Edges => ({
  top: Math.max(inner.top, outer.top),
  left: Math.max(inner.left, outer.left),
  bottom: Math.min(inner.bottom, outer.bottom),
  right: Math.min(inner.right, outer.right),
});

/** Of a thumb, in the window: from where, how long, and where it is across. And what there is to scroll. */
interface Track extends Omit<Scrolled, "at"> {
  readonly from: number;
  readonly length: number;
  readonly across: number;
}

interface Bars {
  /** What they are in. */
  readonly place: HTMLElement;
  readonly thumbs: ReadonlyMap<Axis, HTMLElement>;
  /** As they were measured last: while something only scrolls, they stay. */
  tracks: ReadonlyMap<Axis, Track>;
  /** Where the layer begins in the window, and how large it is drawn: a dialog grows as it comes. */
  layer: Pick<DOMRect, "left" | "top" | "width">;
  /** What it is in and scrolls too, from the inside. */
  readonly around: ReadonlyArray<Element>;
  readonly stop: () => void;
  leaving?: number | undefined;
}

interface Dragged {
  readonly scroller: Element;
  readonly axis: Axis;
  /** Where on the thumb it is held. */
  readonly held: number;
}

const lengthAt = (event: PointerEvent, axis: Axis) => (axis === "y" ? event.clientY : event.clientX);

/** Draws them from now on. */
export function drawScrollBars(): void {
  const ours = window.matchMedia(OURS);
  const all = new Map<Element, Bars>();
  const scrollerOf = new WeakMap<EventTarget, Pick<Dragged, "scroller" | "axis">>();
  let dragged: Dragged | undefined;

  /** What the pointer is on, as somebody sees it. */
  const targetOf = (event: MouseEvent): EventTarget | undefined => {
    const [target] = event.composedPath();
    if (target instanceof Element && target.matches(UNSEEN)) {
      const [, below] = document.elementsFromPoint(event.clientX, event.clientY);
      return below !== undefined && scrollerOf.has(below) ? below : target;
    }
    return target;
  };

  const measure = (scroller: Element, bars: Bars) => {
    const { around, thumbs } = bars;
    const box = scroller.getBoundingClientRect();
    const { top, left, bottom, right } = around.map((one) => one.getBoundingClientRect()).reduce<Edges>(within, box);
    // Where both are, neither lies over the other.
    const corner = thumbs.size === 2 ? ACROSS - ROOM : 0;
    bars.layer = bars.place.getBoundingClientRect();
    const [high, wide] = [bottom - top - 2 * ROOM - corner, right - left - 2 * ROOM - corner];
    bars.tracks = new Map(
      [...thumbs.keys()].map((axis) => [
        axis,
        axis === "y"
          ? { ...sizeAlong(axis, scroller), from: top + ROOM, length: high, across: right - ACROSS }
          : { ...sizeAlong(axis, scroller), from: left + ROOM, length: wide, across: bottom - ACROSS },
      ]),
    );
  };
  const draw = (scroller: Element, { thumbs, tracks, layer }: Bars, isMeasured: boolean) => {
    for (const [axis, thumb] of thumbs) {
      const track = tracks.get(axis);
      const at = axis === "y" ? scroller.scrollTop : scroller.scrollLeft;
      const found = track && scroller.isConnected ? thumbOn(track.length, { ...track, at }) : undefined;
      if (isMeasured) {
        thumb.hidden = found === undefined;
        thumb.style[axis === "y" ? "height" : "width"] = `${(found?.length ?? 0) / layer.width}px`;
      }
      if (track !== undefined && found !== undefined) {
        const start = track.from + found.start;
        const [x, y] = axis === "y" ? [track.across, start] : [start, track.across];
        thumb.style.transform = `translate(${(x - layer.left) / layer.width}px, ${(y - layer.top) / layer.width}px)`;
      }
    }
  };

  const scrolled = new Set<Element>();
  const resized = new Set<Element>();
  let frame = 0;
  /** Once for all that a frame brings, after everything else has done its part of it. */
  const placeSoon = (scroller: Element, how: Set<Element>) => {
    how.add(scroller);
    frame ||= window.requestAnimationFrame(() => {
      frame = 0;
      for (const [one, bars] of all) {
        // What is in something that has scrolled has moved along.
        const isMoved = resized.has(one) || bars.around.some((outer) => scrolled.has(outer) || resized.has(outer));
        if (isMoved) {
          measure(one, bars);
        }
        if (isMoved || scrolled.has(one)) {
          draw(one, bars, isMoved);
        }
      }
      scrolled.clear();
      resized.clear();
    });
  };

  const remove = (scroller: Element) => {
    all.get(scroller)?.stop();
    all.delete(scroller);
  };
  const leave = (scroller: Element, bars: Bars) => {
    if (dragged?.scroller === scroller || bars.leaving !== undefined) {
      return;
    }
    for (const thumb of bars.thumbs.values()) {
      delete thumb.dataset["shown"];
    }
    bars.leaving = window.setTimeout(() => {
      remove(scroller);
    }, STAYS);
  };
  const show = (scroller: Element, around: ReadonlyArray<Element>) => {
    const axes = AXES.filter((axis) => goesAlong(axis, scroller));
    const before = all.get(scroller);
    if (before !== undefined && before.thumbs.size === axes.length && axes.every((axis) => before.thumbs.has(axis))) {
      window.clearTimeout(before.leaving);
      before.leaving = undefined;
      for (const thumb of before.thumbs.values()) {
        thumb.dataset["shown"] = "";
      }
      placeSoon(scroller, resized);
      return;
    }
    remove(scroller);
    const thumbs = new Map(
      axes.map((axis) => {
        const thumb = document.createElement("div");
        thumb.dataset["axis"] = axis;
        scrollerOf.set(thumb, { scroller, axis });
        return [axis, thumb] as const;
      }),
    );
    const place = document.createElement("div");
    place.className = PLACE;
    place.dataset["scrollBars"] = "";
    place.ariaHidden = "true";
    place.append(...thumbs.values());
    const listening = new AbortController();
    // Here and not at the document, which does not hear of those in a shadow.
    scroller.addEventListener(
      "scroll",
      () => {
        placeSoon(scroller, scrolled);
      },
      { passive: true, signal: listening.signal },
    );
    const sizes = new ResizeObserver(() => {
      placeSoon(scroller, resized);
    });
    const observe = () => {
      for (const one of [scroller, ...scroller.children]) {
        sizes.observe(one);
      }
    };
    observe();
    const rows = new MutationObserver(() => {
      observe();
      placeSoon(scroller, resized);
    });
    rows.observe(scroller, { childList: true });
    layerOf(scroller).append(place);
    const bars: Bars = {
      place,
      thumbs,
      tracks: new Map(),
      layer: place.getBoundingClientRect(),
      around,
      stop: () => {
        listening.abort();
        sizes.disconnect();
        rows.disconnect();
        place.remove();
      },
    };
    all.set(scroller, bars);
    measure(scroller, bars);
    draw(scroller, bars, true);
    window.requestAnimationFrame(() => {
      for (const thumb of thumbs.values()) {
        thumb.dataset["shown"] = "";
      }
    });
  };
  /** Those that scroll and have the pointer over them, or what a key has scrolled, from the inside. */
  const showOnly = (path: ReadonlyArray<EventTarget>) => {
    const scrollers = path.filter(
      (one): one is Element =>
        one instanceof Element && one !== document.documentElement && AXES.some((axis) => goesAlong(axis, one)),
    );
    for (const [scroller, bars] of all) {
      if (!scrollers.includes(scroller)) {
        leave(scroller, bars);
      }
    }
    for (const [index, scroller] of scrollers.entries()) {
      show(scroller, scrollers.slice(index + 1));
    }
  };

  let over: EventTarget | undefined;
  let looking = 0;
  const hasBars = (path: ReadonlyArray<EventTarget>) => path.some((one) => one instanceof Element && all.has(one));
  const look = (path: ReadonlyArray<EventTarget>) => {
    window.cancelAnimationFrame(looking);
    looking = window.requestAnimationFrame(() => {
      showOnly(ours.matches ? path : []);
    });
  };
  const onMove = (event: PointerEvent) => {
    const path = event.composedPath();
    const target = targetOf(event);
    if (dragged !== undefined || target === undefined || scrollerOf.has(target)) {
      return;
    }
    // More may have come into it since the pointer did, as into a page that was still loading.
    if (target === over && hasBars(path)) {
      return;
    }
    over = target;
    look(event.pointerType === "touch" ? [] : path);
  };
  const onLeave = () => {
    over = undefined;
    window.cancelAnimationFrame(looking);
    if (dragged === undefined) {
      showOnly([]);
    }
  };

  let keyAt = -BY_KEY;
  const onKey = ({ timeStamp }: KeyboardEvent) => {
    keyAt = timeStamp;
  };
  const onScroll = ({ target, timeStamp }: Event) => {
    if (target instanceof Element && ours.matches && timeStamp - keyAt < BY_KEY && !all.has(target)) {
      show(target, []);
      const bars = all.get(target);
      if (bars !== undefined) {
        window.setTimeout(() => {
          if (over === undefined || !(over instanceof Node && target.contains(over))) {
            leave(target, bars);
          }
        }, STAYS);
      }
    }
  };

  const onPress = (event: PointerEvent) => {
    const thumb = targetOf(event);
    const found = thumb === undefined ? undefined : scrollerOf.get(thumb);
    if (found === undefined || !(thumb instanceof HTMLElement) || event.button !== 0) {
      return;
    }
    const box = thumb.getBoundingClientRect();
    dragged = { ...found, held: lengthAt(event, found.axis) - (found.axis === "y" ? box.top : box.left) };
    thumb.dataset["dragged"] = "";
    thumb.setPointerCapture(event.pointerId);
  };
  const onDrag = (event: PointerEvent) => {
    const track = dragged && all.get(dragged.scroller)?.tracks.get(dragged.axis);
    if (dragged === undefined || track === undefined) {
      return;
    }
    const { scroller, axis, held } = dragged;
    const to = scrolledBy(lengthAt(event, axis) - held - track.from, track.length, track);
    scroller.scrollTo({ [axis === "y" ? "top" : "left"]: to, behavior: "instant" });
  };
  const onRelease = () => {
    if (dragged !== undefined) {
      const { scroller, axis } = dragged;
      dragged = undefined;
      delete all.get(scroller)?.thumbs.get(axis)?.dataset["dragged"];
      over = undefined;
    }
  };
  /** Nobody else hears of a press on a thumb: a menu would close, as that is not in it, and a field lose the focus. */
  const keepToItself = (event: MouseEvent) => {
    const target = targetOf(event);
    if (target !== undefined && scrollerOf.has(target)) {
      event.stopImmediatePropagation();
      event.preventDefault();
    }
  };
  const onWheel = (event: WheelEvent) => {
    const path = event.composedPath();
    const target = targetOf(event);
    const found = target === undefined ? undefined : scrollerOf.get(target);
    if (found === undefined) {
      if (!hasBars(path)) {
        look(path);
      }
    } else if (!event.ctrlKey) {
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      found.scroller.scrollBy({ top: event.deltaY * unit, left: event.deltaX * unit, behavior: "instant" });
    }
  };

  const first = { capture: true } as const;
  const passive = { capture: true, passive: true } as const;
  window.addEventListener("pointermove", onDrag, passive);
  window.addEventListener("pointermove", onMove, passive);
  document.documentElement.addEventListener("pointerleave", onLeave, { passive: true });
  window.addEventListener("pointerdown", onPress, first);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    window.addEventListener(type, onRelease, passive);
  }
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "contextmenu"] as const) {
    window.addEventListener(type, keepToItself, first);
  }
  window.addEventListener("wheel", onWheel, passive);
  window.addEventListener("keydown", onKey, passive);
  document.addEventListener("scroll", onScroll, passive);
}
