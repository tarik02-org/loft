import { agent, oneHere, openApp, user } from "./app.ts";
import { keptSaying, leave, openAway, partFromOthers, tellAll } from "./closed.ts";

import { expect, it } from "vite-plus/test";

// The tabs of a project are as this device had them, until the server says that another one has arranged them since.

const NAMES = ["tides"];
const DRAFT = `"draft"`;
type App = Awaited<ReturnType<typeof openApp>>;
const saved = (app: App) => app.server.asked("projects.saveLayout").map(({ layout }) => layout);
const hasDraft = (layout: unknown) => JSON.stringify(layout).includes(DRAFT);

it("takes over how tabs were arranged elsewhere, leaves those that are open as they are, and saves nothing over it", async () => {
  const before = await openApp(NAMES, tellAll);
  before.say("tides", "idle", [user("When is high water?"), agent("At noon")]);
  await before.open("tides");
  await before.sees("At noon");
  await before.until("the tabs on the server", () => saved(before).length > 0);
  const alone = saved(before).at(-1);
  expect(hasDraft(alone)).toBe(false);
  window.history.pushState(null, "", "/projects/project of tides?draft=true");
  await before.until("a tab that is none", () => before.tabs().includes("New thread"));
  await before.open("tides");
  await before.until("these too", () => hasDraft(saved(before).at(-1)));
  leave();
  await keptSaying(DRAFT);
  before.server.isAway = true;
  before.server.lose();
  // The page from before goes on, and keeps how its own tabs are.
  await partFromOthers();

  const app = await openAway(NAMES);
  app.say("tides", "idle", [user("When is high water?"), agent("At noon")]);
  // Somebody has closed it on another device.
  app.server.answer("projects.layout", () => alone ?? null);
  await app.open("tides");
  await app.sees("At noon");
  expect(app.tabs()).toContain("New thread");
  const said = oneHere("main [data-anchored-scroll] [data-anchor]");
  app.server.isAway = false;
  await app.until("the tabs as they are now", () => !app.tabs().includes("New thread"));
  expect(said?.isConnected).toBe(true);
  expect(app.count("At noon")).toBe(1);
  // What is not saved yet is saved then.
  leave();
  expect(saved(app).filter(hasDraft)).toEqual([]);
});
