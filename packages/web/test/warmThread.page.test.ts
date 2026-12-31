import { agent, openApp, user } from "./app.ts";

import * as motion from "@loft/ui/foldMotion";
import { expect, it, vi } from "vite-plus/test";

// As in production: rendering twice consumes the arrival before the row can move.
vi.mock(import("react"), async (load) => {
  const react = await load();
  return { ...react, StrictMode: react.Fragment };
});

it("animates only the reply that comes after returning to a thread", async () => {
  const app = await openApp(["harbour"]);
  app.know("weather", {});
  app.say("harbour", "idle", [user("The crossing?"), agent("At nine.")]);
  await app.open("harbour");
  await app.sees("At nine.");
  await app.open("weather");
  const now = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => now() + 1000);
  const moved = vi.spyOn(motion, "easeHeight");
  app.say("harbour", "idle", [user("Which pier?"), agent("Pier three."), user("Where?"), agent("By the market.")]);
  await app.until("the answer in the hidden tab", () => document.body.textContent.includes("By the market."));
  await app.open("harbour");
  await app.sees("By the market.");
  const rows = () =>
    moved.mock.calls.flatMap(([place]) => (place.hasAttribute("data-anchor") ? [place.textContent] : []));
  expect(rows()).toEqual([]);
  app.say("harbour", "idle", [agent("Boarding now.")]);
  await app.sees("Boarding now.");
  expect(rows()).toEqual([expect.stringContaining("Boarding now.")]);
});
