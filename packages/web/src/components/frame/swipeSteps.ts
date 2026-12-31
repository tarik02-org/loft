// Two-finger horizontal trackpad swipe back/forward for Electron windows, which lack Chromium's browser-layer
// overscroll history swiper. Regular browsers handle this natively once horizontal overscroll is not blocked.

/** Accumulated horizontal pixel delta needed to trigger a history step. */
const THRESHOLD = 100;
/** Minimum smooth wheel events in a gesture, rejecting single-tick horizontal mouse tilt wheels. */
const MIN_EVENTS = 3;
/** Combined travel before locking out gestures that aren't predominantly horizontal. */
const AXIS_LOCK = 12;
/** Required ratio of horizontal to vertical travel so vertical scrolls with slight drift never misfire. */
const HORIZONTAL_RATIO = 1.5;
/** Silence in milliseconds that ends a trackpad gesture (and its momentum tail). */
const IDLE_GAP = 150;
/** Minimum milliseconds after a triggered step before a new gesture can trigger another. */
const COOLDOWN = 400;

export interface SwipeStepsOptions {
  readonly step: (direction: -1 | 1) => void;
  /** From −1 (back) to 1 (forward), with 0 at rest. */
  readonly progress: (value: number) => void;
  /** Monotonic millisecond clock, injected in tests so nothing sleeps. */
  readonly now?: () => number;
}

/**
 * Whether any element under the gesture scrolls horizontally or explicitly contains horizontal overscroll (wide tables,
 * unwrapped diffs/code, overflowing dock tabs, including inside Shadow DOM).
 */
function hasHorizontalScroller(event: WheelEvent): boolean {
  for (const node of event.composedPath()) {
    if (!(node instanceof Element) || node === document.documentElement || node === document.body) {
      continue;
    }
    const style = getComputedStyle(node);
    if (style.overscrollBehaviorX === "contain" || style.overscrollBehaviorX === "none") {
      return true;
    }
    if (node.scrollWidth - node.clientWidth > 1 && /auto|scroll/.test(style.overflowX)) {
      return true;
    }
  }
  return false;
}

/** Follows horizontal two-finger trackpad swipes on `window`, until what it returns is called. */
export function followSwipeSteps({ step, progress, now = () => performance.now() }: SwipeStepsOptions): () => void {
  let state: "idle" | "locked" | "triggered" = "idle";
  let sumX = 0;
  let absY = 0;
  let events = 0;
  let lastAt = -Infinity;
  let triggeredAt = -Infinity;

  let timer: number | undefined;
  const retract = () => {
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
      progress(0);
    }
  };
  const lock = () => {
    state = "locked";
    retract();
  };

  const reset = () => {
    retract();
    state = "idle";
    sumX = 0;
    absY = 0;
    events = 0;
  };

  const onWheel = (event: WheelEvent) => {
    const time = now();
    const gap = time - lastAt;
    lastAt = time;

    if (state === "triggered") {
      if (gap >= IDLE_GAP && time - triggeredAt >= COOLDOWN) {
        reset();
      } else {
        return;
      }
    } else if (gap >= IDLE_GAP) {
      reset();
    }

    if (state === "locked") {
      return;
    }

    // Pinch-zoom sets ctrlKey; Shift+wheel is horizontal scroll with a mouse; non-pixel wheels are discrete mice.
    if (
      event.defaultPrevented ||
      event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    ) {
      lock();
      return;
    }

    if (hasHorizontalScroller(event)) {
      lock();
      return;
    }

    if (event.deltaX === 0 && event.deltaY === 0) {
      return;
    }

    sumX += event.deltaX;
    absY += Math.abs(event.deltaY);
    if (event.deltaX !== 0) {
      events += 1;
    }

    const absX = Math.abs(sumX);
    if (absX + absY >= AXIS_LOCK && absX < absY * HORIZONTAL_RATIO) {
      lock();
      return;
    }

    const ready = absX >= THRESHOLD && events >= MIN_EVENTS;
    if (events > 1 && absX >= AXIS_LOCK) {
      window.clearTimeout(timer);
      const share = ready ? 1 : Math.min(absX / THRESHOLD, 0.99);
      progress(sumX < 0 ? -share : share);
      timer = window.setTimeout(retract, IDLE_GAP);
    } else {
      retract();
    }
    if (ready) {
      const direction: -1 | 1 = sumX < 0 ? -1 : 1;
      state = "triggered";
      triggeredAt = time;
      step(direction);
    }
  };

  window.addEventListener("wheel", onWheel, { passive: true });
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("wheel", onWheel);
  };
}
