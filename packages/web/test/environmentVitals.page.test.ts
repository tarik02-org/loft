import { oneHere, openApp } from "./app.ts";

import type { SeenVitals } from "@loft/domain/Vitals";
import { beforeAll, expect, it } from "vite-plus/test";

// How environments do, in their rows and as one is opened.

const GB = 1024 ** 3;
const seen = (free: number, used = 11): SeenVitals => {
  const at = Date.now();
  return {
    of: "harbor",
    at,
    vitals: {
      system: "Debian 14",
      // Well within the day: the app's clock is a little behind.
      startedAt: at - 3.5 * 24 * 3_600_000,
      processor: { used: 0.12, threads: 16 },
      load: { one: 1.24, five: 1, fifteen: 0.5 },
      memory: { used: used * GB, size: 32 * GB },
      disks: [{ folder: "~", free: free * GB, size: 460 * GB }],
    },
    hour: [{ at, processor: 0.12, memory: 0.34 }],
  };
};

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["garden"], (server) => {
    server.answer("computers.waiting", () => []);
    server.answer("environments.vitals", () => [[seen(309)]]);
  });
  app.workOn("garden", "harbor");
});
const partOf = (name: string) => oneHere(`main [aria-label="${name}"]`);

it("says in the row of an environment how it does, and marks what is scarce", async () => {
  await app.open("garden");
  window.history.pushState(null, "", "/environments");
  await app.until("the numbers", () => partOf("Processor")?.textContent === "12%");
  expect([partOf("Memory")?.textContent, partOf("Disk")?.textContent]).toEqual(["11 of 32 GB", "309 GB free"]);
  const isMarked = (name: string) => partOf(name)?.className.includes("warning") === true;
  expect([isMarked("Memory"), isMarked("Disk")]).toEqual([false, false]);
  app.server.tell("environments.vitals", [[seen(4, 31.5)]]);
  await app.until("the new ones", () => partOf("Disk")?.textContent === "4 GB free");
  expect([isMarked("Memory"), isMarked("Disk")]).toEqual([true, true]);
});

const facts = () => document.querySelector("[role=dialog] [aria-label='How it does']")?.textContent ?? "";

it("has all of it as one is opened", async () => {
  await app.press("harbor");
  await app.until("what is known", () => facts().includes("Debian 14"));
  for (const fact of ["12% of 16 threads", "4 GB free of 460 GB", "1.2 · 1.0 · 0.5", "3d ago"]) {
    expect(facts()).toContain(fact);
  }
});
