import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";
import { keptAs, leave, openAway, tellAll } from "./closed.ts";

import { expect, it } from "vite-plus/test";

const NAMES = ["tides"];
const SAYS = "This list can't be shown while offline";
const inBar = () =>
  [...document.querySelectorAll("a, button")].some(
    (one) => (one.getAttribute("aria-label") ?? one.textContent) === "Pull requests",
  );

it("has the pages of plugins where there is no server, which say so, and goes on once there is", async () => {
  sizePage(PHONE);
  const before = await openApp(NAMES, (server) => {
    tellAll(server);
    server.answer("plugins.watch", () => [[coding]]);
  });
  await before.until("the page in the bar", inBar);
  leave();
  await keptAs("the plugins on this device", (all) => all.some((key) => key.startsWith("part/plugins")));
  before.server.isAway = true;
  before.server.lose();

  const app = await openAway(NAMES);
  app.server.answer("plugins.watch", () => [[coding]]);
  await app.touch("Pull requests");
  await app.sees(SAYS);
  expect(document.querySelector("[role=status][aria-label=Loading]")).toBeNull();

  app.server.isAway = false;
  await app.misses(SAYS);
  await app.until("the plugin asks its other half", () => app.server.askingPlugins.has(coding.id));

  // What does not run there any more is gone here too.
  app.server.tell("plugins.watch", [[{ ...coding, state: { _tag: "Off" } }]]);
  await app.until("the bar without it", () => !inBar());
});
