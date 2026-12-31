import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { expect, it } from "vite-plus/test";

// What a page of the settings says while a plugin that has it, or the server, is not there.

const OFFLINE = "This can't be shown while offline";
const box = () => document.querySelector("[role=dialog][aria-label=Settings]");
const title = () => box()?.querySelector("header h2")?.textContent;
const goTo = (page: string) => {
  window.history.pushState(null, "", `/?settings=${page}`);
};

it("waits for the page of a plugin, and says without a connection that it cannot be shown", async () => {
  const app = await openApp(["tides"], (server) => {
    server.withhold("plugins.watch");
  });
  goTo("coding");
  await app.until("the settings", () => title() !== undefined);
  // Not the first page that there is.
  expect(title()).toBe("");
  expect(box()?.textContent).not.toContain("MCP servers");

  app.server.answerAgain("plugins.watch", () => [[coding]]);
  app.server.lose();
  await app.until("the page", () => title() === "Coding");
  // Its half in the server never says what is connected.
  expect(box()?.textContent).not.toContain(OFFLINE);
  app.server.isAway = true;
  app.server.lose();
  await app.until("why nothing comes", () => box()?.textContent.includes(OFFLINE) === true);
  // Whoever goes to another page then knows it already.
  goTo("general");
  await app.until("another page", () => title() === "General");
  goTo("coding");
  await app.until("the page again", () => title() === "Coding");
  // Once for the whole page, however many lists of it do not come.
  expect(box()?.textContent.split(OFFLINE)).toHaveLength(2);
});
