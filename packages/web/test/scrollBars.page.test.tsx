import { agent, openApp, user } from "./app.ts";
import { afterwards, draw } from "./draw.ts";
import { drag, isBarAt, place, placeScroller, point, seenAt } from "./painted.ts";
import { WIDE } from "./page.ts";

import { MenuAt } from "@loft/ui/ContextMenu";
import { Dialog, DialogContent } from "@loft/ui/dialog";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

import styles from "../src/styles/styles.css?raw";

// A scrollbar lies over what it scrolls, and under whatever covers that.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"]);
  app.say(
    "tides",
    "idle",
    Array.from({ length: 30 }, (_, index) => [user(`Question ${index}.`), agent(`Answer ${index}.`)]).flat(),
  );
  await app.open("tides");
  await app.sees("Answer 29.");
});

const menu = () => document.querySelector<HTMLElement>("[role=menu]");
const nothing = () => undefined;
const entries = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ label: `Entry ${index}`, onSelect: nothing }));

/** The list at the left with its bar, which begins at the top of it and is 179 high. */
async function pointAtSidebar(): Promise<HTMLElement> {
  await app.until("no menu", () => menu() === null);
  const list = document.querySelector<HTMLElement>("nav[aria-label=Projects]");
  const placed = list?.clientHeight === 600 ? list : placeScroller(list, new DOMRect(0, 100, 250, 600), 2000);
  placed.scrollTop = 0;
  point("pointermove", 100, 600);
  await app.until("the bar of the sidebar", () => isBarAt(245, 110));
  return placed;
}

it("takes the native bars away from the window and the parts that scroll inside it", () => {
  // This page reads neither Tailwind nor nested rules. Give it the desktop rule up to the WebKit fallback.
  const desktop = /@media \(hover: hover\)[^{]*\{[^{]*\{[^{}]*?scrollbar-width: none;/.exec(styles)?.[0];
  const style = document.createElement("style");
  style.textContent = `${desktop} } } .dv-tabs-container { scrollbar-width: thin; }`;
  document.head.append(style);
  afterwards(() => style.remove());
  const tabs = document.createElement("div");
  tabs.className = "dv-tabs-container";
  document.body.append(tabs);
  afterwards(() => tabs.remove());
  for (const element of [document.documentElement, document.body, tabs]) {
    expect(getComputedStyle(element).getPropertyValue("scrollbar-width")).toBe("none");
  }
});

it("shows the bar of what has grown under the pointer, as soon as that moves", async () => {
  const list = document.createElement("div");
  list.className = "overflow-y-auto";
  document.body.append(list);
  afterwards(() => list.remove());
  const all = new DOMRect(300, 100, 400, 600);
  placeScroller(list, all, 600);
  point("pointermove", 500, 300);
  await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
  expect(isBarAt(695, 110)).toBe(false);

  placeScroller(list, all, 3000);
  point("pointermove", 510, 300);
  await app.until("the bar of the list", () => isBarAt(695, 110));
});

it("has the menu of a row lie over the bar of the sidebar, which goes on where it is free", async () => {
  const list = await pointAtSidebar();
  flushSync(() => {
    app
      .besides("Settle tides")
      ?.closest(".group\\/row")
      ?.querySelector("a")
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 150 }));
  });
  await app.until("the menu", () => menu() !== null);
  afterwards(() => {
    app.key("Escape", { on: menu() });
  });
  const own = place(menu(), new DOMRect(200, 150, 200, 300));
  const row = place(own.querySelector("[role=menuitem]"), new DOMRect(200, 200, 200, 30));
  expect(isBarAt(245, 120)).toBe(true);
  expect(seenAt(245, 160)).toBe(own);
  expect(seenAt(245, 215)).toBe(row);

  let presses = 0;
  own.addEventListener("pointerdown", () => {
    presses += 1;
  });
  drag(245, 215, 400);
  expect(presses).toBe(1);
  expect(list.scrollTop).toBe(0);

  drag(245, 120, 140);
  expect(presses).toBe(1);
  expect(list.scrollTop).toBeGreaterThan(0);
  expect(menu()).toBe(own);
});

it("has a dialog lie over the bar of the conversation", async () => {
  const all = new DOMRect(0, 0, WIDE.width, WIDE.height);
  const conversation = place(document.querySelector("[data-anchored-scroll]"), all);
  const [edge, end] = [WIDE.width - 5, WIDE.height - 10];
  point("pointermove", 800, 400);
  await app.until("the bar of the conversation", () => isBarAt(edge, end));
  draw(
    <Dialog open>
      <DialogContent>Tides</DialogContent>
    </Dialog>,
  );
  await app.until("the dialog", () => document.querySelector("[data-slot=dialog-popup]") !== null);
  place(document.querySelector("[data-slot=dialog-backdrop]"), all);
  const around = place(document.querySelector("[data-slot=dialog-viewport]"), all);
  expect(seenAt(edge, end)).toBe(around);
  const { scrollTop } = conversation;
  drag(edge, end, 100);
  expect(conversation.scrollTop).toBe(scrollTop);
});

it("shows the bar of a long menu in it, and not the one below it", async () => {
  const list = await pointAtSidebar();
  draw(<MenuAt entries={entries(60)} at={{ x: 50, y: 150 }} open onOpenChange={nothing} />);
  await app.until("the menu", () => menu() !== null);
  const all = new DOMRect(50, 150, 200, 300);
  const own = place(menu(), all);
  const inner = placeScroller(own.querySelector(".overflow-y-auto"), all, 3000);
  expect(seenAt(245, 230)).toBe(inner);
  point("pointermove", 100, 300);
  await app.until("its own bar", () => isBarAt(245, 160));
  expect(seenAt(245, 230)).toBe(inner);
  drag(245, 160, 260);
  expect(inner.scrollTop).toBeGreaterThan(0);
  expect(list.scrollTop).toBe(0);
  expect(menu()).toBe(own);
});

it("shows the bar of a dialog under a menu in it", async () => {
  draw(
    <Dialog open>
      <DialogContent>
        <div data-long="" className="overflow-y-auto" />
        <MenuAt entries={entries(3)} at={{ x: 1100, y: 250 }} open onOpenChange={nothing} />
      </DialogContent>
    </Dialog>,
  );
  await app.until("the menu", () => menu() !== null);
  const all = new DOMRect(0, 0, WIDE.width, WIDE.height);
  const within = new DOMRect(400, 200, 800, 500);
  place(document.querySelector("[data-slot=dialog-backdrop]"), all);
  place(document.querySelector("[data-slot=dialog-viewport]"), all);
  place(document.querySelector("[data-slot=dialog-popup]"), within);
  const inner = placeScroller(document.querySelector("[data-long]"), within, 2000);
  const own = place(menu(), new DOMRect(1100, 250, 300, 300));
  point("pointermove", 600, 400);
  await app.until("the bar of the dialog", () => isBarAt(1195, 215));
  expect(seenAt(1195, 300)).toBe(own);
  drag(1195, 300, 500);
  expect(inner.scrollTop).toBe(0);
  drag(1195, 215, 240);
  expect(inner.scrollTop).toBeGreaterThan(0);
  expect(menu()).toBe(own);
});

it("shows the bar of what scrolls in a shadow under what covers that", async () => {
  const { place: page } = draw(
    <div className="isolate">
      <div data-host="" />
      <div data-over="" className="z-40" />
    </div>,
  );
  const inner = document.createElement("div");
  inner.className = "overflow-y-auto";
  inner.style.overflowY = "auto";
  page.querySelector("[data-host]")?.attachShadow({ mode: "open" }).append(inner);
  placeScroller(inner, new DOMRect(400, 0, 400, 500), 2000);
  const over = place(page.querySelector("[data-over]"), new DOMRect(700, 50, 200, 300));
  point("pointermove", 500, 400);
  await app.until("the bar", () => isBarAt(795, 10));
  expect(seenAt(795, 100)).toBe(over);
  drag(795, 10, 40);
  expect(inner.scrollTop).toBeGreaterThan(0);
});

it("leaves a menu open for a press on a bar beside it, over which it has laid what closes it", async () => {
  await app.until("no menu", () => menu() === null);
  const all = new DOMRect(0, 0, WIDE.width, WIDE.height);
  const conversation = place(document.querySelector("[data-anchored-scroll]"), all);
  const [edge, end] = [WIDE.width - 5, WIDE.height - 10];
  point("pointermove", 800, 400);
  await app.until("the bar of the conversation", () => isBarAt(edge, end));
  draw(<MenuAt entries={entries(3)} at={{ x: 600, y: 150 }} open onOpenChange={nothing} />);
  await app.until("the menu", () => menu() !== null);
  const own = place(menu(), new DOMRect(600, 150, 200, 100));
  const unseen = place(document.querySelector("[role=presentation][data-base-ui-inert]:not([data-slot])"), all);
  expect(seenAt(edge, end)).toBe(unseen);
  let presses = 0;
  unseen.addEventListener("pointerdown", () => {
    presses += 1;
  });
  const { scrollTop } = conversation;
  drag(edge, end, 400);
  expect(presses).toBe(0);
  expect(conversation.scrollTop).toBeLessThan(scrollTop);
  expect(menu()).toBe(own);
  drag(400, 600, 600);
  expect(presses).toBe(1);
});
