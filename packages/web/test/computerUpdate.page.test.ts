import type { Computer } from "@loft/domain/Computer";
import { EnvironmentId } from "@loft/domain/Environment";
import { LINKS, updatableId } from "@loft/domain/Updatable";
import { NO_ZONE } from "@loft/domain/Zones";
import { beforeAll, expect, it } from "vite-plus/test";

import { openApp } from "./app.ts";
import { servePage } from "./page.ts";

const id = EnvironmentId.make("studio");
const older: Computer = {
  environmentId: id,
  key: "a key",
  system: "macos",
  arch: "aarch64",
  state: "Connected",
  seenAt: 0,
  paused: null,
  trouble: null,
  tickets: [],
  rules: { folders: [], network: "off", sites: [] },
  version: "0.2.0",
  update: null,
};
const UPDATE: NonNullable<Computer["update"]> = { version: "0.3.0", by: "Loft", isAsked: false, problem: null };
const page = () => document.body.textContent;

let app: Awaited<ReturnType<typeof openApp>>;
let computer: Computer = { ...older, update: UPDATE };
/** How the server has it from now on. */
const become = (change: Partial<Omit<Computer, "update">>, next: Partial<typeof UPDATE> | null) => {
  computer = { ...older, ...change, update: next === null ? null : { ...UPDATE, ...next } };
  app.server.tell("changes.watch", [["computers"]]);
};

beforeAll(async () => {
  servePage("https:");
  app = await openApp(["garden"]);
  const { server } = app;
  server.answer("computers.waiting", () => []);
  server.answer("environments.list", () => [{ id, name: "studio", target: { _tag: "Computer" }, zones: NO_ZONE }]);
  server.answer("computers.list", () => [computer]);
  await app.open("garden");
  window.history.pushState(null, "", "/environments");
  await app.until("the computer", () => page().includes("studio"));
});

it("has a computer updated from its row, says while that goes on, and why it failed", async () => {
  await app.until("the update", () => page().includes("Update available"));
  app.server.answer("updates.start", () => {
    become({}, { isAsked: true });
  });
  await app.press("Update");
  await app.until("it to go on", () => page().includes("Updating"));
  expect(app.server.asked("updates.start")).toEqual([{ id: updatableId(LINKS, id), isNow: false }]);

  become({ state: "Away" }, { isAsked: true });
  await app.until("it to wait", () => page().includes("Updates when it's back"));

  become({}, { problem: "It is not signed" });
  await app.until("the button again", () => page().includes("Update available"));
  await app.press("studio");
  await app.until("why", () => page().includes("Couldn't update to 0.3.0: It is not signed"));

  become({ version: "0.3.0" }, null);
  await app.until("the version", () => page().includes("Version 0.3.0"));
  expect(page()).not.toContain("Update available");
});

it("shows the command where Loft cannot send anything", async () => {
  // Its page is open since the test before.
  become({}, { by: "Command" });
  await app.until("the command", () => page().includes("~/.loft/bin/loft update"));

  app.server.answer("computers.invite", () => ({ word: "word-1", until: Date.now() + 600_000, pin: null }));
  app.server.answer("computers.uninvite", () => undefined);
  become({}, { by: "Connecting" });
  await app.until("the button for it", () => page().includes("Show command"));
  await app.press("Show command");
  await app.until("the command that adds one", () => page().includes("https://loft.test/link/word-1 | sh"));
  // Nothing was sent since the test before.
  expect(app.server.asked("updates.start")).toHaveLength(1);
});
