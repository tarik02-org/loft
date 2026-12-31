import { inApp } from "./inApp.tsx";
import { placeOnPage } from "./page.ts";

import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach } from "vite-plus/test";

const leaving: Array<() => void> = [];
afterEach(() => {
  for (const leave of leaving.splice(0)) {
    leave();
  }
});

/** Has this done once the test is over, whatever came of it. */
export const afterwards = (leave: () => void): void => {
  leaving.push(leave);
};

/** Draws something on a page, until the test is over or `leave` is called. */
export function draw(children: ReactNode) {
  const place = placeOnPage();
  const root = createRoot(place);
  const leave = () => {
    root.unmount();
    place.remove();
  };
  afterwards(leave);
  const redraw = (next: ReactNode) => {
    flushSync(() => {
      root.render(inApp(next));
    });
  };
  redraw(children);
  return { place, leave, redraw };
}

/** Types into a field, within `flushSync`. Not by the element's own `value`, by which React tells whether it was typed. */
export function typeInto(field: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, text);
  // Without its kind it would be the browser that has filled it in.
  field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
}

/**
 * Has React finish what it has drawn. It runs effects a moment later, or before it draws the next thing, wherever that is,
 * and while developing each of them twice: what listens since then is told to stop, and to begin again.
 */
export function finishDrawing(): void {
  const beside = createRoot(document.createElement("div"));
  flushSync(() => {
    beside.render("anything");
  });
  beside.unmount();
}
