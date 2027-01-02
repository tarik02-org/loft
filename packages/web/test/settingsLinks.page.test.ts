import { expect, it } from "vite-plus/test";

import { agent, allHere, oneHere, openApp, user } from "./app.ts";

// A link to a setting shows it over what is open, and closing it leads back there.

const LINKS = {
  "the small model": `${window.location.origin}/?settings=tasks&row=part:small`,
  "another thread": `${window.location.origin}/threads/tides?settings=tasks&row=part:small`,
  "the tasks": "loft:settings/tasks/part:small",
};

const app = await openApp(["harbour"], (server) => {
  server.answer("harnesses.kinds", () => []);
});
const dialog = () => oneHere('[role="dialog"]');

it.each(Object.entries(LINKS))(
  "opens %s over the thread that has it",
  async (name, href) => {
    app.say("harbour", "idle", [user("Which one?"), agent(`See [${name}](${href}).`)]);
    await app.open("harbour");
    await app.sees(name);
    allHere("a, button")
      .find(({ textContent }) => textContent === name)
      ?.click();
    await app.until("the address", () => window.location.search.includes("settings=tasks"));
    expect(window.location.pathname).toBe("/threads/harbour");
    expect(new URLSearchParams(window.location.search).get("row")).toBe("part:small");
    await app.until("the settings", () => dialog()?.textContent.includes("Models by task") === true);

    oneHere('[role="dialog"] [aria-label="Close settings"]')?.click();
    await app.until("the thread", () => window.location.search === "" && dialog() === null);
    expect(window.location.pathname).toBe("/threads/harbour");
  },
  60_000,
);

it("leaves no menu of the message field open above the settings that it leads to", async () => {
  const search = () => document.querySelector("[aria-label='Search equipment']");
  await app.press("Equipment: nothing added");
  await app.until("the menu", () => search() !== null);
  allHere("a")
    .find(({ textContent }) => textContent === "Equipment settings")
    ?.click();
  await app.until("the settings", () => new URLSearchParams(window.location.search).get("settings") === "general");
  await app.until("the menu to be gone", () => search() === null);
});
