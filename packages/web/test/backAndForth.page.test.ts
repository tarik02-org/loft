import { openApp } from "./app.ts";
import { draw } from "./draw.ts";

import { createElement } from "react";
import { flushSync } from "react-dom";
import { SwipeArrows } from "#/components/frame/SwipeArrows.tsx";
import { stepHistory } from "#/components/frame/steps.ts";
import { followSwipeSteps } from "#/components/frame/swipeSteps.ts";
import { beforeAll, expect, it } from "vite-plus/test";

// The arrows beside the button of the sidebar, which go through the browser's own history.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides", "charts", "winds", "buoys"]);
});

const arrow = (name: "Back" | "Forward") => document.querySelector<HTMLButtonElement>(`button[aria-label=${name}]`);
const canGo = () => ({ back: arrow("Back")?.disabled === false, forward: arrow("Forward")?.disabled === false });
/** What was in front is noted a moment later. Noted only on the way back, this page forgets what is ahead: no browser does. */
const comesTo = async (name: string) => {
  await app.comesTo(name);
  await new Promise((resolve) => {
    window.setTimeout(resolve, 50);
  });
};
const go = async (name: "Back" | "Forward", to: string) => {
  arrow(name)?.click();
  await comesTo(to);
};
/** Goes to a thread as a person does, by the sidebar. */
const goTo = async (name: string) => {
  const row = () => document.querySelector<HTMLElement>(`nav[aria-label=Projects] a[href="/threads/${name}"]`);
  await app.until(`${name} in the sidebar`, () => row() !== null);
  row()?.click();
  await comesTo(name);
};

it("goes back to where somebody was and forward again, until there is nothing more", async () => {
  await goTo("tides");
  await goTo("charts");
  await goTo("winds");
  expect(canGo()).toEqual({ back: true, forward: false });
  await go("Back", "charts");
  await go("Back", "tides");
  expect(canGo().forward).toBe(true);
  await go("Forward", "charts");
  // The browser's own is the same.
  window.history.forward();
  await comesTo("winds");
  await app.until("no way forward", () => !canGo().forward);
  await go("Back", "charts");
  // Who goes on from there has no way forward any more.
  await goTo("tides");
  await app.until("no way forward", () => !canGo().forward);
});

it("has a step from one tab to the next, also after a press on where one is already", async () => {
  await goTo("winds");
  app.fork("winds");
  await app.until("the tab of the other thread", () => app.tabs().includes("Fork of winds"));
  await app.open("winds");
  const tab = [...document.querySelectorAll(".dv-tab")].find((one) => one.textContent.includes("Fork of winds"));
  // The library goes by the first of them.
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    tab?.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0 }));
  }
  await comesTo("Fork of winds");
  arrow("Back")?.click();
  await app.until("the first thread", () => window.location.pathname === "/threads/winds");
  await comesTo("winds");
  expect(canGo().forward).toBe(true);
});

it("goes by keys, also from the message field", async () => {
  await goTo("charts");
  await goTo("buoys");
  app.focusMessage();
  expect(app.key("[", { code: "BracketLeft", ctrlKey: true })).toBe(true);
  await comesTo("charts");
  expect(app.key("]", { code: "BracketRight", ctrlKey: true })).toBe(true);
  await app.comesTo("buoys");
});

const inSettings = () => new URLSearchParams(window.location.search).get("settings");
it("takes the settings for one step, and for none once they are closed", async () => {
  await goTo("tides");
  await goTo("charts");
  await app.touch("Settings");
  await app.until("the settings", () => inSettings() !== null);
  await app.touch("Panels");
  await app.until("a page of them", () => inSettings() === "panels");
  await app.press("Close settings");
  await app.until("the thread", () => inSettings() === null);
  expect(window.location.pathname).toBe("/threads/charts");
  await comesTo("charts");
  await go("Back", "tides");
});

it("passes by what is gone", async () => {
  await goTo("tides");
  await goTo("buoys");
  await goTo("charts");
  app.remove("buoys");
  await app.until("no buoys", () => app.besides("Settle buoys") === undefined);
  await go("Back", "tides");
  await go("Forward", "charts");
  expect(app.tabs()).not.toContain("buoys");
});

it("goes back and forward by trackpad swipe, keeping the arrows in sync, and leaves horizontal scrollers alone", async () => {
  await goTo("tides");
  await goTo("charts");
  let time = 1000;
  const shown: Array<number> = [];
  const stop = followSwipeSteps({
    step: stepHistory,
    progress: (value) => {
      shown.push(value);
    },
    now: () => time,
  });
  const swipe = (target: EventTarget, deltas: ReadonlyArray<number>) => {
    for (const deltaX of deltas) {
      time += 16;
      target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, composed: true, cancelable: true, deltaX }));
    }
  };
  try {
    const main = document.querySelector("main") ?? document.body;
    swipe(main, [-30, -40, -45, -25, -15]);
    expect(shown.at(-1)).toBe(-1);
    await comesTo("tides");
    expect(canGo()).toEqual({ back: true, forward: true });

    // Horizontal scroller inside the page does not trigger navigation.
    time += 500;
    const wide = main.appendChild(document.createElement("div"));
    wide.style.overflowX = "auto";
    Object.defineProperties(wide, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } });
    shown.length = 0;
    swipe(wide, [-30, -40, -45]);
    expect(shown.filter((value) => value !== 0)).toEqual([]);
    wide.remove();
    expect(window.location.pathname).toBe("/threads/tides");

    // Swipe left goes forward again.
    time += 500;
    swipe(main, [30, 40, 45]);
    expect(shown.at(-1)).toBe(1);
    await comesTo("charts");
    await app.until("no way forward", () => !canGo().forward);
  } finally {
    stop();
  }
});

it("does not block horizontal overscroll on vertical-only page scrollers", async () => {
  await app.touch("Settings");
  await app.until("the settings", () => document.querySelector("[role=dialog] [class*=overflow-y-auto]") !== null);
  const panes = document.querySelectorAll("[role=dialog] .overflow-y-auto");
  expect(panes.length).toBeGreaterThan(0);
  for (const pane of panes) {
    expect(pane.className).not.toMatch(/\boverscroll-(?:x-)?(?:contain|none)\b/);
  }
  await app.press("Close settings");
  await app.until("the thread", () => inSettings() === null);
});

it("shows only a reachable swipe, follows a reversal and retracts when the swipe stops", async () => {
  await goTo("charts");
  await goTo("tides");
  const { place } = draw(createElement(SwipeArrows));
  const ring = (side: string) => place.querySelector(`[data-swipe=${side}] circle`);
  const swipe = (...deltas: Array<number>) => {
    flushSync(() => {
      for (const deltaX of deltas) {
        place.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaX }));
      }
    });
  };
  swipe(25, 25);
  expect(ring("forward")?.getAttribute("stroke-dashoffset")).toBe("1");
  swipe(-50, -30, -20);
  expect(ring("back")?.getAttribute("stroke-dashoffset")).toBe("0.5");
  swipe(25);
  expect(ring("back")?.getAttribute("stroke-dashoffset")).toBe("0.75");
  await app.until("the arrow slides away", () => ring("back")?.getAttribute("stroke-dashoffset") === "1");
  expect(window.location.pathname).toBe("/threads/tides");
});
