import { typeInto } from "./draw.ts";
import { openApp } from "./app.ts";

import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

// Whoever leaves what they have typed and not saved is asked, whichever way they go.

const app = await openApp(["Tides", "Charts"], (server) => {
  server.answer("secrets.list", () => ({ stores: [], secrets: [] }));
  server.answer("settings.change", ({ instructions }) => (typeof instructions === "string" ? { instructions } : {}));
});
const TIDES = "project of Tides";
const projectPath = `/projects/${encodeURIComponent(TIDES)}`;

/** The dialog on top. */
const top = () => [...document.querySelectorAll<HTMLElement>("[role=dialog]")].at(-1);
const isAsked = () => top()?.textContent.includes("Save what you typed?") === true;
const answer = async (name: "Cancel" | "Don't save" | "Save") => {
  await app.until("the question", isAsked);
  flushSync(() => {
    [...(top()?.querySelectorAll("button") ?? [])].find(({ textContent }) => textContent === name)?.click();
  });
  await app.until("the question to be over", () => !isAsked());
};
const field = (name: string) =>
  [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].find(
    (one) =>
      one.getAttribute("aria-label") === name ||
      [...(one.labels ?? [])].some((label) => label.textContent.startsWith(name)),
  );
/** Types, and stays in the field. */
const type = async (name: string, text: string) => {
  await app.until(`the field ${name}`, () => field(name) !== undefined);
  flushSync(() => {
    const found = field(name);
    if (found !== undefined) {
      found.focus();
      typeInto(found, text);
    }
  });
};
/** The settings of a project, from a thread of another one: a step further, as the router counts them. */
const openProjectSettings = async () => {
  await app.open("Charts");
  window.history.pushState(
    { __TSR_index: 1 },
    "",
    `${projectPath}?projectSettings=${encodeURIComponent(TIDES)}&row=part:instructions`,
  );
  await app.until("the settings of the project", () => field("Instructions") !== undefined);
};
/** Presses the row of the thread in the sidebar. */
const follow = async (name: string) => {
  const row = () => document.querySelector<HTMLElement>(`nav[aria-label=Projects] a[href="/threads/${name}"]`);
  await app.until(`${name} in the sidebar`, () => row() !== null);
  row()?.click();
};
const said = () => app.server.asked("projects.configure").map(({ settings }) => settings.instructions);
const isLeaving = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

it("asks who goes back from what they typed in the settings of a project, and lets them stay", async () => {
  await openProjectSettings();
  expect(isLeaving()).toBe(false);
  await type("Instructions", "Boats come in at dawn.");
  expect(isLeaving()).toBe(true);
  window.history.back();
  await answer("Cancel");
  await app.until("the page to be the same", () => window.location.pathname === projectPath);
  expect(field("Instructions")?.value).toBe("Boats come in at dawn.");
  expect(said()).toEqual([]);
  window.history.back();
  await answer("Save");
  await app.comesTo("Charts");
  expect(said()).toEqual(["Boats come in at dawn."]);
  expect(isLeaving()).toBe(false);
});

it("asks who follows a link, and saves nothing that is not wanted", async () => {
  await openProjectSettings();
  await type("Instructions", "Boats come in at dusk.");
  await follow("Charts");
  await answer("Cancel");
  expect(window.location.pathname).toBe(projectPath);
  await follow("Charts");
  await answer("Don't save");
  await app.comesTo("Charts");
  expect(said()).not.toContain("Boats come in at dusk.");
});

it("stays where it could not be saved, with what was typed", async () => {
  app.server.answer("projects.configure", () => {
    throw new Error("The tide is out");
  });
  await openProjectSettings();
  await type("Instructions", "Boats come in at noon.");
  window.history.back();
  await answer("Save");
  await app.until("why it was not saved", () => document.body.textContent.includes("The tide is out"));
  expect(window.location.pathname).toBe(projectPath);
  expect(field("Instructions")?.value).toBe("Boats come in at noon.");
  window.history.back();
  await answer("Don't save");
  await app.comesTo("Charts");
});

it("asks before a form is closed by its cross or a key, and not by its own button", async () => {
  await openProjectSettings();
  await app.touch("Where it works");
  const openForm = async () => {
    await app.press("Add to Repositories");
    await app.until("the form", () => field("Address") !== undefined);
  };
  await openForm();
  app.key("Escape", { on: field("Address") ?? null });
  await app.until("the form to be closed", () => field("Address") === undefined);
  await openForm();
  await type("Address", "https://github.com/acme/tides");
  app.key("Escape", { on: field("Address") ?? null });
  await answer("Cancel");
  expect(field("Address")?.value).toBe("https://github.com/acme/tides");
  app.key("Escape", { on: field("Address") ?? null });
  await answer("Don't save");
  await app.until("the form to be closed", () => field("Address") === undefined);
  await openForm();
  await type("Address", "https://github.com/acme/tides");
  await app.press("Cancel");
  await app.until("the form to be closed", () => field("Address") === undefined);
});

it("saves a field of the settings as they are closed, and asks nobody", async () => {
  await app.open("Charts");
  window.history.pushState(null, "", "/threads/Charts?settings=general");
  await type("Instructions", "Water the garden at six.");
  app.key("Escape", { on: field("Instructions") ?? null });
  await app.until("the settings to be closed", () => top() === undefined);
  await app.until("the change", () => app.server.asked("settings.change").length === 1);
  expect(app.server.asked("settings.change")).toMatchObject([{ instructions: "Water the garden at six." }]);
});
