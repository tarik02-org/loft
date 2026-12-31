import { oneHere, openApp } from "./app.ts";
import { keptSaying, openAgain, partFromOthers, tellAll } from "./closed.ts";

import { expect, it, vi } from "vite-plus/test";

const NAMES = ["tides"];
const PROJECT = "/projects/project of tides";
const inFront = () => oneHere("main [role=tab][aria-selected=true]")?.textContent ?? "";

/** Most is kept on the device only now and then, every three seconds. This page is loaded again before that. */
const goBeforeAllIsKept = () => {
  const soon = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (then: () => void, wait = 0) => (wait < 3000 ? soon(then, wait) : 0));
};

it("has the tab in front that was there, soon after somebody has gone to it", async () => {
  goBeforeAllIsKept();
  const before = await openApp(NAMES, tellAll);
  const saved = () => before.server.asked("projects.saveLayout").map(({ layout }) => layout);
  await before.open("tides");
  window.history.pushState(null, "", `${PROJECT}?draft=true`);
  await before.until("the new thread in front", () => inFront().includes("New thread"));
  await keptSaying('"activeView":"draft');
  await before.open("tides");
  await keptSaying('"activeView":"thread:tides"');
  await partFromOthers();
  vi.unstubAllGlobals();

  const app = await openAgain(NAMES, (server) => {
    server.answer("projects.layout", () => saved().at(-1) ?? null);
  });
  window.history.pushState(null, "", PROJECT);
  await app.until("its tabs", () => app.tabs().includes("New thread"));
  await app.until("one of them in front", () => inFront() !== "");
  expect(inFront()).toContain("tides");
});
