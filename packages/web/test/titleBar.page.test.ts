import { placeOnPage } from "./page.ts";

import { followTitleBar } from "@loft/ui/titleBar";
import { afterEach, expect, it } from "vite-plus/test";

// Nothing drags the window for as long as this is there, or no tab could be dropped at its top.
const isHeld = () => document.documentElement.hasAttribute("data-is-dragging");

afterEach(() => {
  Reflect.deleteProperty(navigator, "windowControlsOverlay");
});

it("lets go of the window again when what was dragged is gone before the end", () => {
  Object.defineProperty(navigator, "windowControlsOverlay", {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      visible: true,
      getTitlebarAreaRect: () => new DOMRect(0, 0, 1000, 36),
    }),
  });
  followTitleBar();
  const tab = placeOnPage();
  tab.dispatchEvent(new Event("dragstart", { bubbles: true }));
  expect(isHeld()).toBe(true);
  tab.remove();
  tab.dispatchEvent(new Event("dragend", { bubbles: true }));
  document.body.dispatchEvent(new Event("pointermove", { bubbles: true }));
  expect(isHeld()).toBe(false);
});
