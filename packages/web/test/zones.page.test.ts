import { openApp } from "./app.ts";

import { Rejected } from "@loft/domain/error";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

import { Refused } from "./standInServer.ts";

// A window that shows one zone: `billing` and `notes` are of work, and `garden` of home.

const [WORK, HOME] = [ZoneId.make("work"), ZoneId.make("home")];
const ZONES: ReadonlyArray<Zone> = [
  { id: WORK, name: "Work", isUsual: false, settings: {} },
  { id: HOME, name: "Home", isUsual: true, settings: {} },
];
let zones: ReadonlyArray<Zone> = ZONES.slice(0, 1);
let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["billing", "garden", "notes"], (server) => {
    server.answer("zones.list", () => zones);
    server.answer("threads.start", () => {
      throw new Refused(new Rejected({ reason: { _tag: "Invalid" }, detail: "Not in this test" }));
    });
  });
  app.enter("billing", WORK);
  app.enter("garden", HOME);
  app.enter("notes", WORK);
});

const word = () => document.querySelector<HTMLElement>("[data-app-sidebar] [aria-label^='Zone: ']");
const rowOf = (name: string) =>
  document.querySelector<HTMLElement>(`nav[aria-label=Projects] a[href="/threads/${name}"]`);
const listed = () => ["billing", "garden", "notes"].filter((name) => rowOf(name) !== null);
const goTo = async (name: string) => {
  await app.until(`${name} in the sidebar`, () => rowOf(name) !== null);
  rowOf(name)?.click();
  await app.comesTo(name);
};
const items = () => [...document.querySelectorAll<HTMLElement>("[role=menu] [role=menuitemradio]")];
const openMenu = async () => {
  flushSync(() => {
    word()?.click();
  });
  await app.until("the zones", () => items().length === ZONES.length + 1);
};
const choose = async (name: string) => {
  await openMenu();
  flushSync(() => {
    items()
      .find((one) => one.textContent.startsWith(name))
      ?.click();
  });
  await app.until(name, () => word()?.getAttribute("aria-label")?.startsWith(`Zone: ${name}`) === true);
};

it("is the plain word with a single zone, and a switch once there are two", async () => {
  await app.open("billing");
  await app.until("the sidebar", () => listed().length === 3);
  expect(word()).toBeNull();
  zones = ZONES;
  app.server.tell("changes.watch", [["zones"]]);
  await app.until("the switch", () => word() !== null);
  expect(word()?.textContent).toBe("Loft");
  expect(listed()).toEqual(["billing", "garden", "notes"]);
});

it("shows what is of the zone, and comes back to where somebody was in each", async () => {
  await goTo("billing");
  await choose("Work");
  expect(word()?.textContent).toBe("Work");
  expect(window.location.pathname).toBe("/threads/billing");
  await app.until("no other zone", () => listed().join() === "billing,notes");
  await choose("Home");
  await app.until("the other one", () => listed().join() === "garden");
  // Nobody was there yet, and what was open is not of it.
  await app.until("the start page", () => window.location.pathname === "/");
  await goTo("garden");
  await choose("Work");
  await app.comesTo("billing");
  await choose("Home");
  await app.comesTo("garden");
  await choose("All");
  await app.until("all of them", () => listed().length === 3);
});

it("goes along to the zone of what a link leads to", async () => {
  await goTo("billing");
  await choose("Work");
  await app.open("garden");
  await app.until("its zone", () => word()?.textContent === "Home");
  await app.open("notes");
  await app.until("the first one again", () => word()?.textContent === "Work");
  expect(window.location.pathname).toBe("/threads/notes");
});

it("says that something waits in another zone, and in which", async () => {
  app.ask("garden", "call", {
    _tag: "Questions",
    questions: [{ name: "Beds", question: "How many?", choices: [], several: false }],
    isAwaited: true,
  });
  await choose("Work");
  await app.until(
    "the dot",
    () => word()?.getAttribute("aria-label") === "Zone: Work. An agent needs you in another one",
  );
  await openMenu();
  expect(items().map((one) => one.getAttribute("aria-label") ?? one.textContent)).toEqual([
    "All",
    "Work",
    "Home, 1 waiting for you",
  ]);
  app.key("Escape");
  await choose("Home");
  expect(word()?.getAttribute("aria-label")).toBe("Zone: Home");
});

it("begins a new thread in the zone", async () => {
  await choose("Work");
  await app.pressNew();
  await app.write("Order the paper");
  app.send();
  await app.until("the thread", () => app.server.asked("threads.start").length > 0);
  expect(app.server.asked("threads.start")[0]?.place).toMatchObject({ parentId: null, zoneId: WORK });
});

const picker = () => document.querySelector<HTMLElement>("[data-start] [aria-label^='Zone: ']");
const pickedZone = (name: string) =>
  app.until(`the zone ${name} at the field`, () => picker()?.getAttribute("aria-label") === `Zone: ${name}`);
const pick = async (name: string) => {
  // That of the sidebar may still be on its way out.
  await app.until("no other menu", () => items().length === 0);
  flushSync(() => {
    picker()?.click();
  });
  await app.until("the zones to choose from", () => items().length === ZONES.length);
  flushSync(() => {
    items()
      .find((one) => one.textContent === name)
      ?.click();
  });
  await pickedZone(name);
};

it("says in which zone a new thread will be, the usual one at first, and takes another one", async () => {
  await choose("All");
  await app.pressNew();
  await pickedZone("Home");
  await pick("Work");
  await app.write("Count the paper");
  const before = app.server.asked("threads.start").length;
  app.send();
  await app.until("the thread", () => app.server.asked("threads.start").length > before);
  expect(app.server.asked("threads.start").at(-1)?.place).toMatchObject({ parentId: null, zoneId: WORK });
});

it("leaves behind what another zone does not have, and says what", async () => {
  await app.pressNew();
  window.history.pushState(null, "", "/?project=project of billing");
  await app.until(
    "what it is inside of",
    () => document.querySelector("[data-start] [aria-label='New inside: billing']") !== null,
  );
  await pickedZone("Work");
  await pick("Home");
  await app.sees("No longer available: billing");
  expect(document.querySelector("[data-start] [aria-label='In: no project']")).not.toBeNull();
});

it("asks for no zone where there is only one", async () => {
  zones = ZONES.slice(1);
  app.server.tell("changes.watch", [["zones"]]);
  await app.until("no switch", () => word() === null);
  await app.pressNew();
  expect(picker()).toBeNull();
  zones = ZONES;
  app.server.tell("changes.watch", [["zones"]]);
  await app.until("the switch", () => word() !== null);
});
