import { openApp, user } from "./app.ts";

import { ModelId } from "@loft/domain/Model";
import type { PendingFailover } from "@loft/domain/Thread";
import { beforeAll, expect, it, vi } from "vite-plus/test";

let app: Awaited<ReturnType<typeof openApp>>;

beforeAll(async () => {
  app = await openApp(["switching", "waiting", "clock", "stopped", "days", "probed"], (server) => {
    server.answer("threads.decideFailover", () => undefined);
  });
});

const offer = (id: string): PendingFailover => ({
  id,
  model: ModelId.make("demo/echo"),
  target: ModelId.make("backup/echo"),
  name: "Spare",
  profileId: null,
  reason: "rate_limit",
  until: Date.now() + 300_000,
  deadline: Date.now() + 30_000,
  phase: "countdown",
  trace: [],
  blocked: false,
});

it("addresses the new offer when the first switch also fails", async () => {
  const id = "switching";
  app.say(id, "running", [user("Check the logs")]);
  app.know(id, { pendingFailover: { ...offer("first"), phase: "switch" } });
  await app.open(id);
  await app.sees("Switching to Spare");
  expect(app.count("Switch now")).toBe(0);

  app.know(id, { pendingFailover: { ...offer("second"), name: "Last resort" } });
  await app.sees("Switching to Last resort in");
  const first = await app.button("Switch now");
  expect(first.nextElementSibling).toBe(await app.button("Wait for reset"));
  expect(first.nextElementSibling?.nextElementSibling).toBe(await app.button("Stop thread"));
  await app.press("Switch now");
  await app.until("the second switch", () => app.server.asked("threads.decideFailover", (p) => p.id === id).length > 0);
  expect(app.server.asked("threads.decideFailover", (p) => p.id === id)).toEqual([
    { id, pendingId: "second", decision: "switch" },
  ]);
});

it("can wait for a manual reset and still stop the thread", async () => {
  const id = "waiting";
  const pending: PendingFailover = { ...offer("key"), until: null, reason: "auth" };
  app.server.answer("threads.decideFailover", ({ decision }) => {
    app.know(id, { pendingFailover: { ...pending, phase: decision === "wait" ? "waiting" : decision } });
  });
  app.say(id, "running", [user("Check the logs")]);
  app.know(id, { pendingFailover: pending });
  await app.open(id);
  await app.press("Wait for reset");
  await app.sees("Waiting for reset");
  expect(app.count("Reset in Settings")).toBe(1);
  expect(app.count("Switch now")).toBe(0);

  await app.press("Stop thread");
  await app.misses("Stop thread");
  expect(app.server.asked("threads.decideFailover", (p) => p.id === id)).toEqual([
    { id, pendingId: "key", decision: "wait" },
    { id, pendingId: "key", decision: "stop" },
  ]);
});

it("offers Continue when a failed turn is idle after Stop thread", async () => {
  const id = "stopped";
  app.say(id, "failed", [user("Check the logs"), { _tag: "Failure", text: "No credit left" }]);
  await app.open(id);
  const setState = (state: "running" | "idle") =>
    app.server.tell("threads.events", [{ _tag: "State", state, waiting: [] }], ({ threadId }) => threadId === id);
  await app.button("Continue");
  setState("running");
  const stop = await app.button("Stop");
  setState("idle");
  await app.until("the turn to end", () => !stop.isConnected || stop.getAttribute("aria-label") !== "Stop");
  expect(document.querySelector('button[aria-label="Continue"]')).not.toBeNull();
  const row = app.rowSaying("No credit left");
  expect(row).toBeDefined();
  setState("running");
  await app.button("Stop");
  expect(app.rowSaying("No credit left")).toBe(row);
});

it("counts down to the server's deadline without asking to switch a second time", async () => {
  const id = "clock";
  app.say(id, "running", [user("Check the logs")]);
  await app.open(id);
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  try {
    app.know(id, { pendingFailover: { ...offer("paused"), phase: "waiting" } });
    await app.sees("Waiting for reset");
    vi.advanceTimersByTime(10_000);
    app.know(id, { pendingFailover: offer("timed") });
    await app.sees("Switching to Spare in 30s");
    vi.advanceTimersByTime(29_000);
    await app.sees("Switching to Spare in 1s");
    vi.advanceTimersByTime(1000);
    await app.misses("Switch now");
    expect(app.count("Switching to Spare")).toBe(1);
    expect(app.server.asked("threads.decideFailover", (p) => p.id === id)).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("says when a limit of days lifts, and offers only to stop where there is no backup", async () => {
  const id = "days";
  const at = new Date(Date.now() + 60 * 3_600_000 + 60_000);
  const time = at.toLocaleString(undefined, { weekday: "short" });
  app.say(id, "running", [user("Check the logs")]);
  app.know(id, {
    pendingFailover: { ...offer("days"), target: ModelId.make("demo/echo"), phase: "waiting", until: at.getTime() },
  });
  await app.open(id);
  await app.sees(`Waiting for reset · ${time}`);
  await app.sees("Tries again in 2d");
  expect(app.count("Switch to")).toBe(0);
  await app.button("Stop thread");
});

it("can still switch while it waits, and says that another thread tries first", async () => {
  const id = "probed";
  app.say(id, "running", [user("Check the logs")]);
  app.know(id, { pendingFailover: { ...offer("probed"), phase: "waiting", until: Date.now() - 1000 } });
  await app.open(id);
  await app.sees("Another thread tries it first");
  await app.press("Switch to Spare");
  await app.until("the switch", () => app.server.asked("threads.decideFailover", (p) => p.id === id).length > 0);
  expect(app.server.asked("threads.decideFailover", (p) => p.id === id)).toEqual([
    { id, pendingId: "probed", decision: "switch" },
  ]);
});
