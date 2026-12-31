import type { openApp } from "./app.ts";
import { placeElsewhere } from "./layout.ts";

import { flushSync } from "react-dom";

// Rows of the sidebar, which are dragged by steps. Each row and each heading is 30 high, below the one before it.

export const [TOP, HIGH, WIDE] = [100, 30, 250];

export const list = () => document.querySelector("nav[aria-label=Projects]");
export const rows = () => [...(list()?.querySelectorAll<HTMLElement>("[data-slides]") ?? [])];
/** What the list has from its top on, by headings and names. */
export const shown = () => rows().map((row) => row.querySelector(".truncate")?.textContent ?? row.textContent);
export const rowOf = (name: string) => rows()[shown().indexOf(name)];
/** The row that would have what is dragged go inside of it. */
export const lit = () => {
  const handle = list()?.querySelector("[data-takes-project=now]")?.closest("[data-drag-handle]");
  return handle?.querySelector(".truncate")?.textContent;
};
export const middleOf = (row: HTMLElement | undefined) => (row?.getBoundingClientRect().top ?? 0) + HIGH / 2;

/** Where the row was that is dragged: a picture of it begins there. */
let home: DOMRect | undefined;
const placeOfRow = (element: HTMLElement): DOMRect | undefined => {
  if (element.matches(".cursor-grabbing")) {
    return home;
  }
  // What lies over a row is where that is.
  if (element.hasAttribute("data-takes-project")) {
    return element.closest("[data-drag-handle]")?.getBoundingClientRect();
  }
  const [all, own] = [
    rows(),
    element.matches("[data-slides]") ? [element] : [...element.querySelectorAll("[data-slides]")],
  ];
  const [first, last] = [all.findIndex((row) => row === own[0]), all.findIndex((row) => row === own.at(-1))];
  return list()?.contains(element) !== true || first === -1
    ? undefined
    : new DOMRect(0, TOP + first * HIGH, WIDE, (last - first + 1) * HIGH);
};
/** Has the rows be somewhere, and what else a test has a place for. */
export const placeRows = (other: (element: HTMLElement) => DOMRect | undefined = () => undefined): void => {
  placeElsewhere((element) => other(element) ?? placeOfRow(element));
  Object.assign(document, { elementFromPoint: () => null, elementsFromPoint: () => [] });
};

type App = Pick<Awaited<ReturnType<typeof openApp>>, "until">;
export const say = (type: string, x: number, y: number, on: Element | Document = document) => {
  flushSync(() => {
    on.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
  });
};
export const take = async (app: App, name: string): Promise<void> => {
  const row = rowOf(name);
  const y = middleOf(row);
  home = row?.getBoundingClientRect();
  say("mousedown", 50, y, row?.querySelector("a") ?? undefined);
  say("mousemove", 60, y);
  await app.until("it to fly", () => document.querySelector(".cursor-grabbing") !== null);
};
export const moveTo = (x: number, y: number): void => {
  say("mousemove", x, y);
};
export const letGo = (x: number, y: number): void => {
  say("mouseup", x, y);
};
/** Puts a pinned one where another one is, which gives way first: past its middle, where it would go inside. */
export const dragOnto = async (app: App, name: string, target: string): Promise<void> => {
  const isDown = shown().indexOf(name) < shown().indexOf(target);
  await take(app, name);
  const row = rowOf(target);
  const y = middleOf(row) + (isDown ? 1 : -1) * (HIGH / 2 - 2);
  moveTo(60, y);
  await app.until(`${target} to give way`, () => (row?.closest("[style*=translate3d]") ?? null) !== null);
  letGo(60, y);
};
