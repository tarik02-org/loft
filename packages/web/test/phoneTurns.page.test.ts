import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { beforeAll, beforeEach, expect, it, vi } from "vite-plus/test";

// How pages of a phone come and go: which way, and when nothing moves. The browser moves them, which has no part here.

const page = document.documentElement;
/** What was moved: a page by the browser, or a tab over the page. */
let turns: Array<string | null> = [];
/** Whether the browser has moved the page itself, as after a finger that came from its edge. */
let isSlid = false;
// Before the app hears of it.
window.addEventListener(
  "popstate",
  (event) => {
    Object.assign(event, { hasUAVisualTransition: isSlid });
  },
  { capture: true },
);
Object.assign(document, {
  startViewTransition: (draw: () => Promise<void>) => {
    turns.push(page.getAttribute("data-turns"));
    const drawn = draw();
    return { ready: drawn, finished: drawn, updateCallbackDone: drawn };
  },
});
Object.assign(Element.prototype, {
  getAnimations: () => [],
  animate(this: Element, frames: { readonly translate?: ReadonlyArray<string> }) {
    if (this.matches(".dv-render-overlay") && frames.translate?.includes("100% 0") === true) {
      turns.push(frames.translate[0] === "100% 0" ? "tab in" : "tab out");
    }
    const move = Object.assign(new EventTarget(), {
      effect: null,
      cancel: vi.fn<() => void>(),
      finished: Promise.resolve(),
    });
    window.setTimeout(() => move.dispatchEvent(new Event("finish")));
    return move;
  },
});

// Only a conversation has a height in `layout.ts`, and what has none is scrolled nowhere.
const scrolled = new WeakMap<Element, number>();
const usual = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTop");
Object.defineProperty(HTMLDivElement.prototype, "scrollTop", {
  get(this: HTMLElement) {
    return this.hasAttribute("data-keeps-scroll") ? (scrolled.get(this) ?? 0) : usual?.get?.call(this);
  },
  set(this: HTMLElement, top: number) {
    if (this.hasAttribute("data-keeps-scroll")) {
      scrolled.set(this, top);
    } else {
      usual?.set?.call(this, top);
    }
  },
});
/** Until what is there now has been seen, which takes two frames. */
const isSeen = () =>
  new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        resolve();
      });
    });
  });

let app: Awaited<ReturnType<typeof openApp>>;
const heading = () => document.querySelector("h1")?.textContent;
const areThreadsThere = () =>
  window.location.pathname === "/threads" &&
  document.querySelector("[role=dialog]") === null &&
  heading() === "Threads";
beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(["tides", "charts"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
  });
  await app.until("the threads", areThreadsThere);
});
beforeEach(() => {
  // The page that tests have wants no motion.
  page.removeAttribute("data-calm");
  isSlid = false;
  turns = [];
});
const goBack = async () => {
  await app.touch("Back");
  await app.until("the threads", areThreadsThere);
};
const list = () => document.querySelector<HTMLElement>("[data-keeps-scroll=threads]");

it("has a thread come in and go out again, and the threads be where they were", async () => {
  Object.assign(list() ?? {}, { scrollTop: 300 });
  await app.touch("tides");
  await app.comesTo("tides");
  expect(turns).toEqual(["in"]);
  await goBack();
  expect(turns).toEqual(["in", "out"]);
  await app.until("the place in the list", () => list()?.scrollTop === 300);
  await app.until("the end of the turn", () => !page.hasAttribute("data-turns"));
});

it("only changes between the pages in the bar, and goes into those of the settings", async () => {
  await app.touch("Pull requests");
  await app.until("the pull requests", () => heading() === "Pull requests");
  await app.touch("Threads");
  await app.until("the threads", areThreadsThere);
  await app.touch("Settings");
  await app.until("the settings", () => document.querySelector("[role=dialog]") !== null);
  expect(turns).toEqual([]);
  await app.touch("General");
  await app.until("a page of them", () => window.location.search.includes("general"));
  await app.until("its turn", () => turns.length === 1);
  await app.touch("Back");
  await app.until("the list of them", () => window.location.search.includes("all"));
  await app.until("its turn back", () => turns.length === 2);
  expect(turns).toEqual(["in", "out"]);
  await app.touch("Threads");
  await app.until("the threads", areThreadsThere);
  expect(turns).toHaveLength(2);
});

it("has a tab come over the conversation, and go", async () => {
  await app.touch("tides");
  await app.comesTo("tides");
  await isSeen();
  await app.touch("Files");
  // The address follows what is in front.
  await app.until("the files over it", () => turns.length === 2 && window.location.pathname.startsWith("/projects/"));
  await isSeen();
  await app.touch("Back");
  await app.until("the conversation", () => turns.length === 3);
  expect(turns).toEqual(["in", "tab in", "tab out"]);
  await goBack();
});

it("moves nothing after the browser has, nor where nobody wants motion", async () => {
  await app.touch("tides");
  await app.comesTo("tides");
  isSlid = true;
  window.history.back();
  await app.until("the threads", areThreadsThere);
  expect(turns).toEqual(["in"]);
  isSlid = false;
  page.setAttribute("data-calm", "");
  await app.touch("charts");
  await app.comesTo("charts");
  await goBack();
  expect(turns).toEqual(["in"]);
});
