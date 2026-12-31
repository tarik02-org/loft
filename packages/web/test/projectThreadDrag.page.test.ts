import { allHere, oneHere, openApp } from "./app.ts";
import { haveDrags, pickUp, roomInDock } from "./dragEvents.ts";
import { placeElsewhere } from "./layout.ts";

import { mentionsIn } from "@loft/domain/Mention";
import { beforeAll, expect, it } from "vite-plus/test";

haveDrags();
roomInDock();

let app: Awaited<ReturnType<typeof openApp>>;
const head = () => oneHere("main button[aria-label='All threads of tides']");
const list = () => document.querySelector("nav[aria-label='Threads of tides']");
const row = () =>
  [...(list()?.querySelectorAll("button") ?? [])].find((button) => button.textContent.startsWith("swell"));

beforeAll(async () => {
  app = await openApp(["tides"]);
  app.know("swell", { state: "failed", unread: true });
  await app.open("tides");
  await app.until("the project", () => head() !== null);
});

it("has the project name only in a tip before the tabs, with a sign of what needs an answer", () => {
  expect(head()?.textContent).toBe("");
  expect(head()?.getAttribute("data-tip")).toContain("tides");
  expect(head()?.querySelector("[aria-label^='Needs you']")).toBeTruthy();
});

const take = async () => {
  head()?.click();
  await app.until("the other thread", () => row() !== undefined);
  const drag = pickUp(row() ?? document.body);
  expect(drag).toBeDefined();
  await app.until("the list out of the way", () => list()?.closest(".opacity-0.pointer-events-none") !== null);
  return drag;
};

it("drops a thread into a message, without opening it or keeping the list", async () => {
  const drag = await take();
  drag?.letGo(oneHere("main [data-takes-tabs] [contenteditable=true]"));
  await app.until("the list closed", () => list() === null);
  await app.until("the mention", () => app.written().includes("swell"));
  app.typeAtCaret("here");
  expect(app.written()).toContain("swell here");
  expect(app.tabs()).toEqual(["tides"]);
  app.send();
  await app.until("the message", () => app.server.asked("threads.send").length > 0);
  expect(mentionsIn(app.server.asked("threads.send")[0]?.message.text ?? "")).toMatchObject([
    { kind: "thread", id: "swell" },
  ]);
});

it("opens a thread beside the first one, then moves that same tab back among the others", async () => {
  const target = oneHere("main .dv-content-container");
  if (target === null) {
    throw new Error("No dock group");
  }
  Object.defineProperties(target, { offsetWidth: { value: 1000 }, offsetHeight: { value: 800 } });
  // The pointer is at (0, 0), first near the right edge, then in the middle.
  const dropAt = async (x: number) => {
    placeElsewhere((element) => (element === target ? new DOMRect(-x, -400, 1000, 800) : undefined));
    const drag = await take();
    drag?.letGo(target);
    await app.until("the list closed", () => list() === null);
  };
  await dropAt(950);
  await app.comesTo("swell");
  expect(allHere("main .dv-content-container")).toHaveLength(2);
  await dropAt(500);
  await app.until("one group again", () => allHere("main .dv-content-container").length === 1);
  expect(app.tabs()).toEqual(["tides", "swell"]);
});

it("opens project settings over the same tabs and finds a row on another page", async () => {
  const tabs = app.tabs();
  const path = window.location.pathname;
  head()?.click();
  await app.until("the list", () => row() !== undefined);
  await app.press("Project settings");
  await app.until("project settings", () => oneHere("[role=dialog] [aria-label=Name]") !== null);
  await app.fill("Search settings", "Instructions");
  await app.until("agents", () => oneHere("[role=option]") !== null);
  oneHere("[role=option]")?.click();
  await app.until(
    "the instructions",
    () =>
      window.location.search.includes("instructions") &&
      oneHere("[role=dialog] textarea[aria-label=Instructions]") !== null,
  );
  await app.press("Close settings");
  await app.until("back to the thread", () => oneHere("[role=dialog]") === null);
  expect(window.location.pathname).toBe(path);
  expect(app.tabs()).toEqual(tabs);
});
