import { openApp } from "./app.ts";
import { tellAll } from "./closed.ts";

import { expect, it } from "vite-plus/test";

it("saves how tabs were arranged without a connection once there is one, also where the person is elsewhere by then", async () => {
  const app = await openApp(["tides"], tellAll);
  const saved = () => JSON.stringify(app.server.asked("projects.saveLayout"));
  await app.open("tides");
  await app.until("the tabs on the server", () => saved().includes("thread:tides"));
  app.server.isAway = true;
  app.server.lose();
  window.history.pushState(null, "", "/projects/project of tides?draft=true");
  await app.until("the new thread", () => app.tabs().includes("New thread"));
  window.history.pushState(null, "", "/environments");
  await app.until("a page without tabs", () => app.tabs().length === 0);
  expect(saved()).not.toContain('"activeView":"draft');

  app.server.isAway = false;
  await app.until("that on the server too", () => saved().includes('"activeView":"draft'));
});
