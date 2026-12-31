import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { around } from "./elementAt.ts";

/** What the picker itself draws, which is on no picture. */
export const OVERLAY = "data-element-picker";

const SHARPEST = 2;

/** The picture did not come about. */
export class NotDrawn extends Schema.TaggedError<NotDrawn>()("NotDrawn", { cause: Schema.Defect() }) {}

const groundsAround = (element: Element | undefined): ReadonlyArray<string> =>
  element === undefined ? [] : [...groundsAround(around(element)), getComputedStyle(element).backgroundColor];

/** The color that is seen behind an element, which would stand on nothing by itself. Many of ours let another one through. */
function groundOf(element: Element): string {
  const canvas = new OffscreenCanvas(1, 1).getContext("2d");
  if (canvas === null) {
    return "white";
  }
  for (const color of ["white", ...groundsAround(around(element))]) {
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
  }
  const [red, green, blue] = canvas.getImageData(0, 0, 1, 1).data;
  return `rgb(${red}, ${green}, ${blue})`;
}

/** The part of its box that is in the window, by its place on the page. */
function inSight(element: Element) {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  const [x, y] = [Math.max(left, 0), Math.max(top, 0)];
  return {
    x: x + window.scrollX,
    y: y + window.scrollY,
    width: Math.max(1, Math.min(right, window.innerWidth) - x),
    height: Math.max(1, Math.min(bottom, window.innerHeight) - y),
  };
}

const waitFor = <A>(start: () => Promise<A>) =>
  Effect.tryPromise({ try: start, catch: (cause) => new NotDrawn({ cause }) });

/** A PNG of what is in sight of an element. The browser lets no page look at itself, so it is drawn again from its styles. */
export const shoot = Effect.fnUntraced(function* (element: Element) {
  const { snapdom } = yield* waitFor(() => import("@zumer/snapdom"));
  const picture = yield* waitFor(() =>
    snapdom.toBlob(element, {
      type: "png",
      clip: inSight(element),
      dpr: Math.min(window.devicePixelRatio, SHARPEST),
      backgroundColor: groundOf(element),
      exclude: `[${OVERLAY}]`,
      excludeMode: "remove",
    }),
  );
  return new Uint8Array(yield* waitFor(() => picture.arrayBuffer()));
});
