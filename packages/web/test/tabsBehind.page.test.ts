import { agent, openApp, user } from "./app.ts";

import { expect, it } from "vite-plus/test";

const setLine = (saveData: boolean) => {
  Object.defineProperty(navigator, "connection", { value: { saveData }, configurable: true });
};

it("reads a thread behind the one in front by itself only on a good line, and else once somebody looks at it", async () => {
  setLine(true);
  const app = await openApp(["tides"]);
  const isAskedFor = (name: string) =>
    app.server.asked("threads.events", ({ threadId }) => threadId === name).length > 0;
  app.say("tides", "idle", [user("When is high water?"), agent("At noon")]);
  await app.open("tides");
  await app.sees("At noon");
  // A new one gets its tab behind the one that is read.
  app.know("piers", { createdAt: Date.now() });
  await app.until("the tab behind", () => app.tabs().includes("piers"));

  setLine(false);
  // It comes later than the other one, and has its turn after it.
  app.know("gauges", { createdAt: Date.now() + 1 });
  await app.until("the one that may be read", () => isAskedFor("gauges"));
  expect(isAskedFor("piers")).toBe(false);

  await app.open("piers");
  expect(isAskedFor("piers")).toBe(true);
});
