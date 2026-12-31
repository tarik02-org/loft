import { oneHere, openApp } from "./app.ts";

import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

// A project that is made by its name alone, before there is any thread in it.

const HARBOUR = ProjectId.make("project of Harbour");
// The first is that of all projects here.
const [PERSONAL, WORK] = [ZoneId.make("personal"), ZoneId.make("work")];
const ZONES: ReadonlyArray<Zone> = [
  { id: PERSONAL, name: "Personal", isUsual: true, settings: {} },
  { id: WORK, name: "Work", isUsual: false, settings: {} },
];
const app = await openApp(["Harbour"], (server) => {
  server.answer("zones.list", () => ZONES);
});

const goTo = (path: string) => {
  window.history.pushState(null, "", path);
};
const dialog = () => [...document.querySelectorAll("[role=dialog]")].at(-1);
const field = () => dialog()?.querySelector<HTMLInputElement>("input[name=name]") ?? null;
const asksFor = (title: string) => app.until(title, () => dialog()?.querySelector("h2")?.textContent === title);
const taken = () => dialog()?.textContent.includes("There is one with this name already") === true;
const made = () => app.server.asked("projects.create").at(-1);
/** The project dialog, without the form over it. */
const comesToPageOf = (name: string) =>
  app.until(`the page of ${name}`, () => dialog()?.getAttribute("aria-label") === `Project settings: ${name}`);

it("is made by its name with Enter, in the zone that is chosen, and shows its page with nothing in it", async () => {
  await app.open("Harbour");
  goTo("/projects");
  await app.press("New project");
  await asksFor("New project");
  await app.until("the caret in the name", () => document.activeElement === field());
  await app.press("In: no other project");
  await app.until("what it can be inside of", () => oneHere("[aria-label='Search projects']") !== null);
  app.key("Escape");
  await app.until("a zone to choose", () => oneHere("[role=dialog] [aria-label=Zone]") !== null);
  await app.fill("Name", "Buoys");
  field()?.form?.requestSubmit();
  await comesToPageOf("Buoys");
  expect(made()).toMatchObject({ parentId: null, name: "Buoys", zoneId: PERSONAL, settings: {} });
  await app.until("no threads yet", () => dialog()?.textContent.includes("No threads yet.") === true);
  await app.until(
    "its row in the sidebar",
    () => document.querySelector("nav[aria-label=Projects]")?.textContent.includes("Buoys") === true,
  );
  expect(app.server.asked("threads.start")).toEqual([]);

  app.key("Escape");
  await app.until("the list", () => dialog() === undefined);
  const link = [...document.querySelectorAll<HTMLAnchorElement>("nav[aria-label=Projects] a")].find((one) =>
    one.textContent.includes("Buoys"),
  );
  expect(new URLSearchParams(link?.search).get("projectPage")).toBe("events");
  link?.click();
  await comesToPageOf("Buoys");
  await app.press("New thread");
  await app.until("a message to write", () => oneHere("[data-start] [contenteditable=true]") !== null);
});

it("is inside of the project where it was asked for, in the zone of that, and says that a name is taken", async () => {
  goTo(`/projects/${encodeURIComponent(HARBOUR)}?projectSettings=${encodeURIComponent(HARBOUR)}`);
  await app.press("New project inside");
  await asksFor("New project");
  expect(oneHere("[role=dialog] [aria-label='In: Harbour']")).not.toBeNull();
  expect(dialog()?.querySelector("[aria-label=Zone]")).toBeNull();
  await app.fill("Name", "Moorings");
  expect(taken()).toBe(false);
  await app.fill("Name", "harbour ");
  await app.until("that it is taken", taken);
  field()?.form?.requestSubmit();
  await comesToPageOf("harbour");
  expect(made()).toMatchObject({ parentId: HARBOUR, name: "harbour" });
  expect(made()).not.toHaveProperty("zoneId");
});
