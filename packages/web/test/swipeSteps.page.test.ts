import { afterEach, expect, it } from "vite-plus/test";

import { followSwipeSteps } from "#/components/frame/swipeSteps.ts";

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.innerHTML = "";
});

interface WheelSpec {
  readonly deltaX?: number;
  readonly deltaY?: number;
  readonly deltaMode?: number;
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
  readonly dt?: number;
}

function makeRig() {
  let time = 1000;
  const steps: Array<-1 | 1> = [];
  stop = followSwipeSteps({
    step: (way) => {
      steps.push(way);
      return true;
    },
    now: () => time,
  });
  const send = (
    target: EventTarget,
    {
      dt = 16,
      deltaX = 0,
      deltaY = 0,
      ctrlKey = false,
      shiftKey = false,
      altKey = false,
      metaKey = false,
      deltaMode = WheelEvent.DOM_DELTA_PIXEL,
    }: WheelSpec,
  ) => {
    time += dt;
    const event = new WheelEvent("wheel", {
      bubbles: true,
      composed: true,
      cancelable: true,
      deltaX,
      deltaY,
      deltaMode,
      ctrlKey,
      shiftKey,
      altKey,
      metaKey,
    });
    // happy-dom's WheelEvent constructor omits MouseEventInit modifiers, so set them when requested.
    if (ctrlKey || shiftKey || altKey || metaKey) {
      Object.defineProperties(event, {
        ctrlKey: { value: ctrlKey },
        shiftKey: { value: shiftKey },
        altKey: { value: altKey },
        metaKey: { value: metaKey },
      });
    }
    target.dispatchEvent(event);
  };
  const swipe = (target: EventTarget, deltas: ReadonlyArray<number>, extra: Omit<WheelSpec, "deltaX"> = {}) => {
    for (const deltaX of deltas) {
      send(target, { deltaX, ...extra });
    }
  };
  const pause = (ms: number) => {
    time += ms;
  };
  return { steps, send, swipe, pause };
}

it("navigates back on a two-finger right swipe and ignores the momentum tail", () => {
  const { steps, swipe, pause } = makeRig();
  const area = document.body.appendChild(document.createElement("div"));

  // Active swipe right (deltaX < 0 -> Back), followed immediately by momentum events.
  swipe(area, [-20, -35, -40, -30, -25, -20, -15, -10, -5]);
  expect(steps).toEqual([-1]);

  // Momentum continuing every 40ms for over 400ms still belongs to the same gesture.
  for (let i = 0; i < 12; i += 1) {
    swipe(area, [-30], { dt: 40 });
  }
  expect(steps).toEqual([-1]);

  // After gesture silence and cooldown, swiping left (deltaX > 0) goes forward once.
  pause(450);
  swipe(area, [25, 35, 45, 30]);
  expect(steps).toEqual([-1, 1]);
});

it("ignores small jitters, single-tick mouse wheels, line-mode wheels, and modified wheels", () => {
  const { steps, send, swipe, pause } = makeRig();
  const area = document.body.appendChild(document.createElement("div"));

  // Below threshold.
  swipe(area, [-20, -20, -20]);
  pause(500);
  // Single discrete tilt-wheel click.
  send(area, { deltaX: -160 });
  pause(500);
  // Line-mode mouse wheel.
  swipe(area, [-40, -40, -40], { deltaMode: WheelEvent.DOM_DELTA_LINE });
  pause(500);
  // Pinch-zoom (ctrlKey) and Shift+scroll.
  swipe(area, [-40, -40, -40], { ctrlKey: true });
  pause(500);
  swipe(area, [-40, -40, -40], { shiftKey: true });
  pause(500);
  swipe(area, [-40, -40, -40], { altKey: true });
  pause(500);
  swipe(area, [-40, -40, -40], { metaKey: true });

  expect(steps).toEqual([]);
});

it("ignores events already claimed with preventDefault", () => {
  const { steps, swipe } = makeRig();
  const widget = document.body.appendChild(document.createElement("div"));
  widget.addEventListener("wheel", (event) => {
    event.preventDefault();
  });

  swipe(widget, [-30, -40, -40, -30]);
  expect(steps).toEqual([]);
});

it("locks out vertical and diagonal scrolls, and cancels when direction reverses", () => {
  const { steps, send, pause } = makeRig();
  const area = document.body.appendChild(document.createElement("div"));

  // Vertical scroll with horizontal drift.
  for (let i = 0; i < 6; i += 1) {
    send(area, { deltaX: -25, deltaY: 30 });
  }
  expect(steps).toEqual([]);

  // Reversing back to zero before threshold does not trigger.
  pause(500);
  send(area, { deltaX: -30 });
  send(area, { deltaX: -30 });
  send(area, { deltaX: 30 });
  send(area, { deltaX: 30 });
  expect(steps).toEqual([]);
});

it("does not trigger over horizontally scrollable containers, including Shadow DOM and overscroll-x-contain", () => {
  const { steps, swipe, pause } = makeRig();

  // Wide horizontal scroller (e.g. wide table, code block, or overflowing dock tab strip).
  const wide = document.body.appendChild(document.createElement("div"));
  wide.style.overflowX = "auto";
  Object.defineProperties(wide, { scrollWidth: { value: 900 }, clientWidth: { value: 400 } });
  const cell = wide.appendChild(document.createElement("span"));

  swipe(cell, [-30, -40, -45]);
  // Even if the pointer drifts onto body mid-gesture, the locked gesture stays locked.
  swipe(document.body, [-40, -40, -40]);
  expect(steps).toEqual([]);

  // Shadow DOM horizontal scroller (e.g. @pierre/diffs [data-code]).
  pause(500);
  const host = document.body.appendChild(document.createElement("div"));
  const shadow = host.attachShadow({ mode: "open" });
  const code = shadow.appendChild(document.createElement("div"));
  code.style.overflowX = "auto";
  Object.defineProperties(code, { scrollWidth: { value: 1200 }, clientWidth: { value: 500 } });
  const line = code.appendChild(document.createElement("span"));
  swipe(line, [-30, -40, -45]);
  expect(steps).toEqual([]);

  // Explicit overscroll-behavior-x: contain (e.g. wide ScrollArea or unwrapped diff).
  pause(500);
  const contained = document.body.appendChild(document.createElement("div"));
  contained.style.overscrollBehaviorX = "contain";
  swipe(contained, [-30, -40, -45]);
  expect(steps).toEqual([]);

  // A vertical-only scroller with overscroll-behavior-y: contain still allows swipe navigation.
  pause(500);
  const vertical = document.body.appendChild(document.createElement("div"));
  vertical.style.overflowY = "auto";
  vertical.style.overscrollBehaviorY = "contain";
  Object.defineProperties(vertical, {
    scrollWidth: { value: 400 },
    clientWidth: { value: 400 },
    scrollHeight: { value: 1200 },
    clientHeight: { value: 400 },
  });
  swipe(vertical, [-30, -40, -45]);
  expect(steps).toEqual([-1]);
});
