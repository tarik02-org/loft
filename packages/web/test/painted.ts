import { placeElsewhere } from "./layout.ts";

import theme from "@loft/ui/theme.css?raw";
import { flushSync } from "react-dom";

// What lies over what. Nothing is painted in this page, and the styles of the app are not there, so this goes by the
// layers that their classes make, and by the order of the page.

document.head.append(
  Object.assign(document.createElement("style"), {
    textContent: ".isolate { isolation: isolate; } .overflow-y-auto { overflow-y: auto; }",
  }),
);

const BARS = "[data-scroll-bars]";
const THUMB = `${BARS} > *`;
const levelOfThumbs = /\[data-scroll-bars\] > \* \{[^}]*?z-index: (?<level>\d+)/.exec(theme)?.groups?.["level"];

/** Where it is in the layer around it. Nothing, if it is no layer of its own. */
function levelOf(element: Element): number | undefined {
  const [level] = [...element.classList].flatMap((one) => /^z-\[?(?<level>\d+)\]?$/.exec(one)?.groups?.["level"] ?? []);
  const own = level ?? (element.matches(THUMB) ? levelOfThumbs : undefined);
  if (own !== undefined) {
    return Number(own);
  }
  return element.matches(".isolate, .fixed") ? 0 : undefined;
}

/** What it is in, also out of a shadow. */
function around(element: Element): Element | null {
  const root = element.getRootNode();
  return element.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
}

/** The layers that it is in, from the outside, and then itself. */
function pathTo(element: Element): ReadonlyArray<Element> {
  const path = [element];
  for (let one = around(element); one !== null; one = around(one)) {
    if (levelOf(one) !== undefined) {
      path.unshift(one);
    }
  }
  return path;
}

function isOver(one: Element, other: Element): boolean {
  const [path, otherPath] = [pathTo(one), pathTo(other)];
  const at = path.findIndex((layer, index) => layer !== otherPath[index]);
  const [own, others] = [path[at], otherPath[at]];
  if (own === undefined || others === undefined) {
    return own !== undefined;
  }
  const by = (levelOf(own) ?? 0) - (levelOf(others) ?? 0);
  return by === 0 ? (others.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 : by > 0;
}

const places = new Map<Element, DOMRect>();
const numbersIn = (text: string) => (text.match(/-?[\d.]+/g) ?? []).map(Number);

function placeOfBar(element: HTMLElement): DOMRect | undefined {
  const { parentElement } = element;
  if (parentElement === null) {
    return undefined;
  }
  if (element.matches(BARS)) {
    const { left, top } = places.get(parentElement) ?? new DOMRect();
    return new DOMRect(left, top, 1, 1);
  }
  if (!element.matches(THUMB)) {
    return undefined;
  }
  const { left, top } = parentElement.getBoundingClientRect();
  const [x = 0, y = 0] = numbersIn(element.style.transform);
  return new DOMRect(left + x, top + y, 10, Number.parseFloat(element.style.height));
}
placeElsewhere((element) => places.get(element) ?? placeOfBar(element));

/** Has something be there. */
export function place<Placed extends Element>(element: Placed | null | undefined, at: DOMRect): Placed {
  if (element === null || element === undefined) {
    throw new Error("There is nothing to place");
  }
  places.set(element, at);
  return element;
}

/** Has it be there and scroll, as what is in it is so high. */
export function placeScroller<Placed extends Element>(
  element: Placed | null | undefined,
  at: DOMRect,
  whole: number,
): Placed {
  const placed = place(element, at);
  for (const [name, value] of Object.entries({
    clientWidth: at.width,
    scrollWidth: at.width,
    clientHeight: at.height,
    scrollHeight: whole,
  })) {
    Object.defineProperty(placed, name, { value, configurable: true });
  }
  return placed;
}

/** What there is at a point, of what has a place, from the top. */
const allAt = (x: number, y: number): ReadonlyArray<Element> =>
  [...places.keys(), ...document.querySelectorAll(`${THUMB}:not([hidden])`)]
    .filter((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return element.isConnected && x >= left && x < right && y >= top && y < bottom;
    })
    .toSorted((one, other) => (isOver(one, other) ? -1 : 1));
Object.assign(document, { elementsFromPoint: allAt });

/** What the pointer comes upon there. */
export const seenAt = (x: number, y: number): Element => allAt(x, y)[0] ?? document.body;

export const isBarAt = (x: number, y: number): boolean => seenAt(x, y).matches(THUMB);

/** What the pointer does at a point, which whoever is seen there hears of. */
export function point(type: "pointermove" | "pointerdown" | "pointerup", x: number, y: number): Element {
  const target = seenAt(x, y);
  flushSync(() => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        button: type === "pointermove" ? -1 : 0,
        clientX: x,
        clientY: y,
      }),
    );
  });
  return target;
}

/** Presses there, goes on to another height, and lets go. */
export function drag(x: number, from: number, to: number): void {
  point("pointerdown", x, from);
  point("pointermove", x, to);
  point("pointerup", x, to);
}
