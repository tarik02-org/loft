import { placeOnPage, sizePage, WIDE } from "./page.ts";

import { atStart, besideButtons, endOfButtons, followTitleBar } from "@loft/ui/titleBar";
import { afterEach, describe, expect, it } from "vite-plus/test";

// Nothing drags the window for as long as this is there, or no tab could be dropped at its top.
const isHeld = () => document.documentElement.hasAttribute("data-is-dragging");

const cleanups: Array<() => void> = [];

const remember = (cleanup: (() => void) | undefined | void) => {
  if (typeof cleanup === "function") {
    cleanups.push(cleanup);
  }
};

interface MockOverlay extends EventTarget {
  visible: boolean;
  rect: DOMRect;
  getTitlebarAreaRect: () => DOMRect;
  update: (visible: boolean, rect: DOMRect) => void;
}

const installOverlay = (visible: boolean, rect: DOMRect): MockOverlay => {
  const target = new EventTarget();
  const overlay: MockOverlay = Object.assign(target, {
    visible,
    rect,
    getTitlebarAreaRect() {
      return overlay.rect;
    },
    update(nextVisible: boolean, nextRect: DOMRect) {
      overlay.visible = nextVisible;
      overlay.rect = nextRect;
      overlay.dispatchEvent(new Event("geometrychange"));
    },
  });
  Object.defineProperty(navigator, "windowControlsOverlay", {
    configurable: true,
    value: overlay,
  });
  return overlay;
};

const withRect = (element: HTMLElement, rect: () => DOMRect) => {
  element.getBoundingClientRect = rect;
};

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-title-bar");
  document.documentElement.removeAttribute("data-is-dragging");
  document.body.style.removeProperty("--title-bar-height");
  document.body.style.removeProperty("--title-bar-start");
  Reflect.deleteProperty(navigator, "windowControlsOverlay");
  sizePage(WIDE);
});

it("lets go of the window again when what was dragged is gone before the end", () => {
  installOverlay(true, new DOMRect(0, 0, 1000, 36));
  remember(followTitleBar());

  const tab = placeOnPage();
  tab.dispatchEvent(new Event("dragstart", { bubbles: true }));
  expect(isHeld()).toBe(true);

  tab.remove();
  tab.dispatchEvent(new Event("dragend", { bubbles: true }));
  document.body.dispatchEvent(new Event("pointermove", { bubbles: true }));
  expect(isHeld()).toBe(false);
});

describe("Window Controls Overlay geometry", () => {
  it("applies macOS-style left overlay rect (x: 78, width: 1202, height: 38)", () => {
    sizePage({ width: 1280, height: 800 });
    installOverlay(true, new DOMRect(78, 0, 1202, 38));
    remember(followTitleBar());

    expect(endOfButtons()).toBe("start");
    expect(document.documentElement.getAttribute("data-title-bar")).toBe("start");
    expect(document.body.style.getPropertyValue("--title-bar-height")).toBe("38px");
    expect(document.body.style.getPropertyValue("--title-bar-start")).toBe("78px");
  });

  it("applies Windows-style right overlay rect (x: 0, width: 1142, height: 38 on 1280px window)", () => {
    sizePage({ width: 1280, height: 800 });
    installOverlay(true, new DOMRect(0, 0, 1142, 38));
    remember(followTitleBar());

    expect(endOfButtons()).toBe("end");
    expect(document.documentElement.getAttribute("data-title-bar")).toBe("end");
    expect(document.body.style.getPropertyValue("--title-bar-height")).toBe("38px");
    expect(document.body.style.getPropertyValue("--title-bar-start")).toBe("0px");

    const header = placeOnPage();
    withRect(header, () => new DOMRect(279, 0, 1001, 48));
    remember(besideButtons(header));

    expect(header.style.getPropertyValue("--room-start")).toBe("0px");
    expect(header.style.getPropertyValue("--room-end")).toBe("138px");
    expect(header.style.getPropertyValue("--room-above")).toBe("0px");
  });

  it("updates cleanly across dynamic geometrychange toggles (visible -> hidden -> visible)", () => {
    sizePage({ width: 1280, height: 800 });
    const overlay = installOverlay(true, new DOMRect(78, 0, 1202, 38));

    // Register corner & header before followTitleBar to verify listener order never leaves stale geometry.
    const corner = document.createElement("div");
    document.body.append(corner);
    withRect(corner, () => {
      const start = Number.parseFloat(document.body.style.getPropertyValue("--title-bar-start") || "0");
      const offset = document.documentElement.getAttribute("data-title-bar") === "start" ? 4 : 11;
      return new DOMRect(start + offset, 0, 70, 38);
    });
    remember(atStart(corner));

    const header = placeOnPage();
    withRect(header, () => new DOMRect(0, 0, 1280, 48));
    remember(besideButtons(header));
    remember(followTitleBar());

    // Initial: macOS left WCO active (78 + 4 + 70 = 152px cleared on the left).
    overlay.update(true, new DOMRect(78, 0, 1202, 38));
    expect(document.documentElement.getAttribute("data-title-bar")).toBe("start");
    expect(document.body.style.getPropertyValue("--title-bar-start")).toBe("78px");
    expect(header.style.getPropertyValue("--room-start")).toBe("152px");
    expect(header.style.getPropertyValue("--room-end")).toBe("0px");

    // Toggle WCO off: title-bar attribute removed, insets reset, Corner moves back to 11..81px.
    overlay.update(false, new DOMRect(0, 0, 0, 0));
    expect(document.documentElement.hasAttribute("data-title-bar")).toBe(false);
    expect(document.body.style.getPropertyValue("--title-bar-height")).toBe("0px");
    expect(document.body.style.getPropertyValue("--title-bar-start")).toBe("0px");
    expect(header.style.getPropertyValue("--room-start")).toBe("81px");
    expect(header.style.getPropertyValue("--room-end")).toBe("0px");

    // Degenerate zero-sized rect while visible=true is treated as hidden.
    overlay.update(true, new DOMRect(0, 0, 0, 0));
    expect(document.documentElement.hasAttribute("data-title-bar")).toBe(false);
    expect(endOfButtons()).toBeUndefined();

    // Toggle WCO back on (Windows right controls): reserves 138px on the right and 81px on the left.
    overlay.update(true, new DOMRect(0, 0, 1142, 38));
    expect(document.documentElement.getAttribute("data-title-bar")).toBe("end");
    expect(document.body.style.getPropertyValue("--title-bar-height")).toBe("38px");
    expect(header.style.getPropertyValue("--room-start")).toBe("81px");
    expect(header.style.getPropertyValue("--room-end")).toBe("138px");
  });

  it("keeps collapsed-sidebar headers clear of both macOS left overlay and Corner buttons", () => {
    sizePage({ width: 1280, height: 800 });
    installOverlay(true, new DOMRect(78, 0, 1202, 38));
    remember(followTitleBar());

    // Corner sits at x=82..152 (zero overlap with [0, 78] macOS traffic lights).
    const corner = document.createElement("div");
    document.body.append(corner);
    withRect(corner, () => new DOMRect(82, 0, 70, 38));
    remember(atStart(corner));

    // Collapsed sidebar: main spans the full viewport from left=0.
    const main = document.createElement("main");
    const header = document.createElement("header");
    main.append(header);
    document.body.append(main);
    withRect(header, () => new DOMRect(0, 0, 1280, 48));
    remember(besideButtons(header));

    expect(corner.getBoundingClientRect().left).toBeGreaterThanOrEqual(78);
    expect(header.style.getPropertyValue("--room-start")).toBe("152px");
    expect(header.style.getPropertyValue("--room-end")).toBe("0px");
    expect(header.style.getPropertyValue("--room-above")).toBe("0px");
  });

  it("drops a fixed-width column header below the title bar when collapsing the sidebar moves it under the overlay", () => {
    sizePage({ width: 1280, height: 800 });
    installOverlay(true, new DOMRect(78, 0, 1202, 38));
    remember(followTitleBar());

    const corner = document.createElement("div");
    document.body.append(corner);
    withRect(corner, () => new DOMRect(82, 0, 70, 38));
    remember(atStart(corner));

    const observed: Array<Element> = [];
    const callbacks: Array<() => void> = [];
    const OriginalResizeObserver = globalThis.ResizeObserver;
    class SpyResizeObserver implements ResizeObserver {
      readonly #callback: () => void;
      constructor(callback: ResizeObserverCallback) {
        this.#callback = () => {
          callback([], this);
        };
        callbacks.push(this.#callback);
      }
      observe(target: Element) {
        observed.push(target);
      }
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = SpyResizeObserver;
    remember(() => {
      globalThis.ResizeObserver = OriginalResizeObserver;
    });

    let sidebarWidth = 279;
    const main = document.createElement("main");
    const aside = document.createElement("aside");
    const header = document.createElement("header");
    aside.append(header);
    main.append(aside);
    document.body.append(main);
    withRect(header, () => new DOMRect(sidebarWidth, 0, 240, 48));
    remember(besideButtons(header));

    // Expanded sidebar: fixed-width aside is at x=279, clear of Corner and traffic lights.
    expect(observed).toContain(main);
    expect(header.style.getPropertyValue("--room-start")).toBe("0px");
    expect(header.style.getPropertyValue("--room-above")).toBe("0px");

    // Collapse sidebar: aside translates to x=0 without resizing itself, so main's ResizeObserver fires.
    sidebarWidth = 0;
    for (const notify of callbacks) {
      notify();
    }
    expect(header.style.getPropertyValue("--room-start")).toBe("0px");
    expect(header.style.getPropertyValue("--room-above")).toBe("38px");
  });

  it("leaves regular browser tabs unaffected when WCO is unavailable or hidden", () => {
    remember(followTitleBar());
    expect(document.documentElement.hasAttribute("data-title-bar")).toBe(false);
    expect(endOfButtons()).toBeUndefined();

    installOverlay(false, new DOMRect(0, 0, 0, 0));
    remember(followTitleBar());
    expect(document.documentElement.hasAttribute("data-title-bar")).toBe(false);
    expect(document.body.style.getPropertyValue("--title-bar-height")).toBe("0px");
    expect(document.body.style.getPropertyValue("--title-bar-start")).toBe("0px");
  });
});
