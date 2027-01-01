import { oneHere, openApp } from "./app.ts";

import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

const HARBOUR = ProjectId.make("project of Harbour");
// The first is that of all projects here.
const [PERSONAL, WORK] = [ZoneId.make("personal"), ZoneId.make("work")];
const ZONES: ReadonlyArray<Zone> = [
  { id: PERSONAL, name: "Personal", isUsual: true, settings: {} },
  { id: WORK, name: "Work", isUsual: false, settings: {} },
];
const app = await openApp(["Harbour"], (server) => {
  server.answer("zones.list", () => ZONES);
  server.withhold("threads.start");
});

const goTo = (path: string) => {
  window.history.pushState(null, "", path);
};
const dialog = () => [...document.querySelectorAll("[role=dialog]")].at(-1);
const empty = () =>
  [...document.querySelectorAll("[data-start] button")].find((button) => button.textContent === "Create empty");
const work = () =>
  [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find((item) => item.textContent === "Work");
const taken = () => oneHere("[data-start]")?.textContent.includes("There is one with this name already") === true;
const made = () => app.server.asked("projects.create").at(-1);
const comesToPageOf = (name: string) =>
  app.until(`the page of ${name}`, () => dialog()?.getAttribute("aria-label") === `Project settings: ${name}`);

const inside = async () => {
  await app.open("Harbour");
  goTo(`/projects/${encodeURIComponent(HARBOUR)}?projectSettings=${encodeURIComponent(HARBOUR)}`);
  await app.press("New project inside");
  await app.until("a new project inside Harbour", () => oneHere("[data-start] [aria-label='In: Harbour']") !== null);
  expect(oneHere("[data-start] [aria-label^='Zone:']")).toBeNull();
};

it("opens an empty project with Enter at the top in the chosen zone", async () => {
  await app.open("Harbour");
  goTo("/projects");
  await app.press("New project");
  await app.press("In: no other project");
  await app.until("what it can be inside of", () => oneHere("[aria-label='Search projects']") !== null);
  app.key("Escape");
  await app.press("Zone: Personal");
  await app.until("the Work zone", () => work() !== undefined);
  work()?.click();
  await app.until("the chosen zone", () => oneHere("[data-start] [aria-label='Zone: Work']") !== null);
  const name = await app.fill("Project name", "Buoys");
  expect(name.form).not.toBeNull();
  name.form?.requestSubmit();
  await comesToPageOf("Buoys");
  expect(made()).toMatchObject({ parentId: null, name: "Buoys", zoneId: WORK, settings: {} });
  await app.until("no threads yet", () => dialog()?.textContent.includes("No threads yet.") === true);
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
  expect(empty()).toBeUndefined();
});

it("warns about a duplicate but lets a named project start empty inside its parent", async () => {
  await inside();
  await app.press("Create empty");
  expect(document.activeElement).toBe(oneHere("[data-start] [aria-label='Project name']"));
  await app.fill("Project name", "Moorings");
  expect(taken()).toBe(false);
  await app.fill("Project name", "harbour ");
  await app.until("that it is taken", taken);
  await app.press("Create empty");
  await comesToPageOf("harbour");
  expect(made()).toMatchObject({ parentId: HARBOUR, name: "harbour" });
  expect(made()).not.toHaveProperty("zoneId");
  expect(app.server.asked("threads.start")).toEqual([]);
  expect(app.besides("harbourDraft")).toBeUndefined();
});

const send = async () => {
  const before = app.server.asked("threads.start").length;
  await app.write("Chart the reef");
  app.send();
  await app.until("the first thread", () => app.server.asked("threads.start").length > before);
  const request = app.server.asked("threads.start").at(-1);
  expect(request?.message.text).toBe("Chart the reef");
  return request?.place;
};

it("starts the first thread in a new project named after the message", async () => {
  await inside();
  await app.until(
    "the caret in the message",
    () => document.activeElement?.matches("[data-start] [contenteditable=true]") === true,
  );
  expect(oneHere("[data-start] [aria-label='Project name']")?.getAttribute("placeholder")).toBe("New project");
  const place = await send();
  expect(place).toMatchObject({ parentId: HARBOUR });
  expect(place).not.toHaveProperty("name");
});

it("uses the chosen name instead of the message for the new project", async () => {
  await inside();
  await app.fill("Project name", " North channel ");
  await app.open("Harbour");
  await app.until("the project draft", () => app.besides("North channelDraft") !== undefined);
  app.besides("North channelDraft")?.click();
  await app.until("the project name again", () => empty() !== undefined);
  await app.fill("Project name", "");
  await app.press("Create empty");
  expect(document.activeElement?.getAttribute("placeholder")).toBe("Name your project");
  await app.fill("Project name", " South channel ");
  expect(await send()).toMatchObject({ parentId: HARBOUR, name: "South channel" });
});
