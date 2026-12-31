import { agent, allHere, openApp, user } from "./app.ts";

import { stays } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { beforeAll, expect, it } from "vite-plus/test";

import { docks } from "#/dock/docks.ts";

// A project is made ready from when the mouse goes down on a link to it. Nobody is there before they let go of it.

const NAMES = ["tides", "harbour", "lights", "ferries"];
const saidIn = (name: string) => `All about ${name}`;

type App = Awaited<ReturnType<typeof openApp>>;
let app: App;
beforeAll(async () => {
  app = await openApp(NAMES);
  for (const name of NAMES) {
    app.say(name, "idle", [user("What do we know?"), agent(saidIn(name))]);
  }
}, 60_000);

const shown = () =>
  allHere("main [data-anchor]")
    .map(({ textContent }) => textContent)
    .join(" ");
const open = async (name: string) => {
  window.history.pushState(null, "", `/threads/${name}`);
  await app.until(`what is said in ${name}`, () => shown().includes(saidIn(name)));
};
const linkTo = (name: string): HTMLElement => {
  const link = document.querySelector<HTMLElement>(`a[href="/threads/${name}"]`);
  if (link === null) {
    throw new Error(`No link leads to ${name}`);
  }
  return link;
};
const point = (type: string, on: Element, more: PointerEventInit = {}) => {
  on.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse", ...more }));
};
/** What is drawn in the page, also behind what is shown. */
const isDrawn = (name: string) => document.querySelector("main")?.textContent.includes(saidIn(name)) === true;
const coming = () => docks.store.getState().coming;
const isFocusSeen = () => document.activeElement?.closest("[data-dock].opacity-0") === null;
const isFocusInField = () => isFocusSeen() && document.activeElement?.closest("[contenteditable=true]") !== null;
/** What it is after a while in which it could have changed. */
const later = <A>(look: () => A): Promise<A> => {
  const before = look();
  return Effect.runPromise(Effect.sync(look).pipe(stays((now) => now === before)));
};
/** Somebody is in a project, and in its field, as always once it was opened. */
const settleIn = async (name: string) => {
  for (const next of [name === "tides" ? "harbour" : "tides", name]) {
    await open(next);
    await app.until(`the focus in the field of ${next}`, isFocusInField);
  }
};

it("draws a project behind what is shown while the mouse is down, and shows it with the click", async () => {
  await open("tides");
  const link = linkTo("harbour");
  point("pointerdown", link);
  await app.until("the other one to be drawn", () => isDrawn("harbour"));
  expect(shown()).toContain(saidIn("tides"));
  expect(shown()).not.toContain(saidIn("harbour"));
  expect(window.location.pathname).toBe("/threads/tides");

  point("pointerup", link);
  link.click();
  await app.until("the other one", () => shown().includes(saidIn("harbour")));
  expect(shown()).not.toContain(saidIn("tides"));
  expect(coming()).toBeUndefined();
});

it("leaves the focus to what is shown while the mouse is down, and takes it once it is shown", async () => {
  await settleIn("tides");
  const link = linkTo("ferries");
  link.focus();
  point("pointerdown", link);
  await app.until("the other one to be drawn", () => isDrawn("ferries"));
  expect(await later(() => document.activeElement)).toBe(link);
  point("pointerup", link);
  link.click();
  await app.until("the other one", () => shown().includes(saidIn("ferries")));
  await app.until("the focus in its field", isFocusInField);
});

it.each([
  ["is dragged", (link: Element) => point("pointermove", link, { clientX: 40 })],
  ["is let go elsewhere", () => point("pointerup", document.body)],
  ["is taken away by the system", (link: Element) => point("pointercancel", link)],
])("leaves it at that where the link %s: nothing is seen, saved or focused", async (_, happens) => {
  await settleIn("tides");
  const link = linkTo("lights");
  link.focus();
  point("pointerdown", link);
  const project = coming();
  expect(project).toBeDefined();
  const told = () =>
    app.server.asked("notifications.seen", ({ threadIds }) => threadIds.some((id) => id === "lights")).length +
    app.server.asked("projects.saveLayout", ({ projectId }) => projectId === project).length;
  await app.until("the other one to be drawn", () => isDrawn("lights"));
  expect(await later(told)).toBe(0);
  happens(link);
  expect(coming()).toBeUndefined();
  expect(await later(told)).toBe(0);
  expect(document.activeElement).toBe(link);
  expect(shown()).toContain(saidIn("tides"));
  expect(window.location.pathname).toBe("/threads/tides");
});

it("makes nothing ready for a finger, for a tab of the browser, or for where somebody is", async () => {
  await open("tides");
  point("pointerdown", linkTo("ferries"), { pointerType: "touch" });
  point("pointerdown", linkTo("ferries"), { ctrlKey: true });
  point("pointerdown", linkTo("tides"));
  expect(coming()).toBeUndefined();
});
