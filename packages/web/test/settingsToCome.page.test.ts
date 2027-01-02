import { allHere, openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { expect, it } from "vite-plus/test";

// What the connections page says while a plugin that has it, or the server, is not there.

const OFFLINE = "This can't be shown while offline";
const box = () => document.querySelector("[role=dialog][aria-label=Settings]");
// One that was left stays in the document, hidden, until the code of the next has come.
const page = () => allHere("[data-anchor=connections]")[0];
const title = () => page()?.querySelector("header h2")?.textContent;
const goTo = (section: string) => {
  window.history.pushState(null, "", section === "general" ? "/?settings=general" : `/connections?section=${section}`);
};

it("waits for the page of a plugin, and says without a connection that it cannot be shown", async () => {
  const app = await openApp(["tides"], (server) => {
    server.withhold("plugins.watch");
  });
  goTo("coding");
  await app.until("the connections page", () => title() !== undefined);
  // Not the first page that there is.
  expect(title()).toBe("");
  expect(page()?.textContent).not.toContain("MCP servers");

  app.server.answerAgain("plugins.watch", () => [[coding]]);
  app.server.lose();
  await app.until("the page", () => title() === "Coding");
  // Its half in the server never says what is connected.
  expect(page()?.textContent).not.toContain(OFFLINE);
  app.server.isAway = true;
  app.server.lose();
  await app.until("why nothing comes", () => page()?.textContent.includes(OFFLINE) === true);
  // Whoever goes to another page then knows it already.
  goTo("general");
  await app.until("another page", () => box()?.querySelector("header h2")?.textContent === "General");
  goTo("coding");
  await app.until("the page again", () => title() === "Coding");
  // Once for the whole page, however many lists of it do not come.
  expect(page()?.textContent.split(OFFLINE)).toHaveLength(2);
});
