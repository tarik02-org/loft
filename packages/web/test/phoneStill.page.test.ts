import { PHONE, sizePage } from "./page.ts";
import { oneHere, openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { afterEach, beforeAll, expect, it } from "vite-plus/test";

// What a finger moves on a phone: the list or the conversation under it, and nothing around that.

const seen = Object.assign(new EventTarget(), { scale: 1, height: PHONE.height, offsetTop: 0 });
Object.defineProperty(window, "visualViewport", { value: seen, configurable: true });
Object.defineProperty(document.documentElement, "clientHeight", { value: PHONE.height });
const see = (part: Partial<typeof seen>) => {
  Object.assign(seen, { height: PHONE.height, offsetTop: 0 }, part);
  seen.dispatchEvent(new Event("scroll"));
};
const KEYBOARD = 344;

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(["tides"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
  });
  await app.until("the threads", () => heading() === "Threads");
});
afterEach(() => {
  see({});
});

/** What its classes say at the width of a phone, without those for a state or for something in it. */
const saysOf = (element: Element) =>
  [...element.classList].flatMap((name) => /^(?:max-(?:sm|md):)?([a-z][a-z-]*)$/.exec(name)?.[1] ?? []);
const isPage = (says: ReadonlyArray<string>) => says.includes("overflow-auto") || says.includes("overflow-y-auto");
/** Whatever would hand a finger on to the page around it, or go up and down though it is only to go aside. */
const loose = () =>
  [...document.querySelectorAll("[class*=overflow-]")]
    .filter((element) => {
      const says = saysOf(element);
      if (says.includes("overflow-x-auto")) {
        return !says.includes("overflow-y-hidden");
      }
      const isWithin = (box: Element | null): boolean =>
        box !== null && (isPage(saysOf(box)) || isWithin(box.parentElement));
      return (
        isPage(says) &&
        !isWithin(element.parentElement) &&
        !says.includes("overscroll-contain") &&
        !says.includes("overscroll-y-contain")
      );
    })
    .map((element) => element.className);

const heading = () =>
  (document.querySelector("[role=dialog] h1, [role=dialog] h2") ?? document.querySelector("h1"))?.textContent;
const goTo = async (address: string, head: string) => {
  window.history.pushState(null, "", address);
  await app.until(address, () => heading() === head);
};
const goToThreads = async () => {
  window.history.pushState(null, "", "/threads");
  await app.until("the threads", () => document.querySelector("[role=dialog]") === null && heading() === "Threads");
};
const PAGES = [
  ["/projects/project%20of%20tides?projectSettings=project%20of%20tides&projectPage=events", "Work"],
  ["/tabs/coding/mine", "Pull requests"],
] as const;
it.each(PAGES)("has nothing on %s that moves what is around it", async (address, head) => {
  await goTo(address, head);
  expect(loose()).toEqual([]);
});

it.each(["all", "general", "plugins"])(
  "has nothing in the settings, at %s, that moves what is around it",
  async (at) => {
    await goToThreads();
    expect(loose()).toEqual([]);
    window.history.pushState(null, "", `/threads?settings=${at}`);
    await app.until("the settings", () => document.querySelector("[role=dialog] [class*=overflow-y-auto]") !== null);
    expect(loose()).toEqual([]);
  },
);

it("has nothing where a thread is begun that moves what is around it", async () => {
  await goToThreads();
  await app.touch("New");
  await app.until("the start page", () => document.querySelector("[data-start]") !== null);
  expect(loose()).toEqual([]);
});

it("has nothing in a conversation that moves what is around it", async () => {
  app.say("tides", "idle", [user("When is high water?")]);
  await app.open("tides");
  await app.sees("When is high water?");
  expect(loose()).toEqual([]);
});

const top = () => document.body.style.getPropertyValue("--phone-top");
it("stays where it is while an iPhone's page bounces, and goes with what the keyboard moves", async () => {
  await goToThreads();
  see({ offsetTop: -60 });
  expect(top()).toBe("0px");
  see({ offsetTop: 60 });
  expect(top()).toBe("0px");
  see({ height: PHONE.height - KEYBOARD, offsetTop: 120 });
  expect(top()).toBe("120px");
  see({ height: PHONE.height - KEYBOARD, offsetTop: KEYBOARD + 60 });
  expect(top()).toBe(`${KEYBOARD}px`);
});

/** Whether the page keeps a finger from drawing it, that goes so far down or aside on something. */
const isHeld = (target: Element, { x = 0, y = 0 }) => {
  const tell = (type: string, clientX: number, clientY: number) => {
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      touches: [{ clientX, clientY }],
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  tell("touchstart", 100, 100);
  return tell("touchmove", 100 + x, 100 + y);
};
it("cannot be drawn by the message field above a keyboard, and a list that scrolls can", async () => {
  await app.open("tides");
  const field = oneHere("main [contenteditable=true]") ?? document.body;
  const list = document.body.appendChild(document.createElement("div"));
  Object.defineProperties(list, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } });
  list.style.overflowY = "auto";
  const row = list.appendChild(document.createElement("p"));
  expect(isHeld(field, { y: 30 })).toBe(false);
  see({ height: PHONE.height - KEYBOARD });
  expect([isHeld(field, { y: 30 }), isHeld(row, { y: 30 }), isHeld(row, { x: 30 })]).toEqual([true, false, true]);
  see({});
  expect(isHeld(field, { y: 30 })).toBe(false);
  list.remove();
});

it("has nothing in the search that moves what is around it", async () => {
  await goToThreads();
  await app.touch("Search");
  await app.until("the search", () => document.querySelector("[role=dialog] input") !== null);
  expect(loose()).toEqual([]);
});
