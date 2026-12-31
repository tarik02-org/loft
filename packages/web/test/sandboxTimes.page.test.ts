import { openApp } from "./app.ts";

import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import { ProviderId, TemplateId } from "@loft/domain/Template";
import { NO_ZONE } from "@loft/domain/Zones";
import { wakeTime } from "@loft/utils/wallClock";
import { afterAll, expect, it, vi } from "vite-plus/test";

const MINUTE = 60_000;
const opened = Date.now();
const asleepAt = (minutes: number): Machine["next"] => ({ state: "cold", at: opened + minutes * MINUTE });

let machine: Machine = {
  environmentId: EnvironmentId.make("tide"),
  spec: {
    provider: ProviderId.make("microsandbox:1"),
    image: "debian",
    cpus: 2,
    memoryMb: 4096,
    setup: "",
    folders: ["~/work"],
    retention: {},
  },
  fromTemplate: {
    provider: ProviderId.make("microsandbox:1"),
    image: "debian",
    cpus: 2,
    memoryMb: 4096,
    setup: "",
    folders: ["~/work"],
    retention: {},
  },
  projectId: null,
  kept: true,
  state: "hot",
  wanted: "hot",
  keepsPrograms: true,
  isAway: false,
  problem: null,
  heldUntil: null,
  archive: null,
  next: asleepAt(15),
};
const app = await openApp(["garden"], (loft) => {
  loft.answer("computers.waiting", () => []);
  loft.answer("environments.vitals", () => [[]]);
  loft.answer("environments.list", () => [
    {
      id: machine.environmentId,
      name: EnvironmentName.make("tide-7f3a"),
      target: { _tag: "Made", templateId: TemplateId.make("t") },
      zones: NO_ZONE,
    },
  ]);
  loft.answer("machines.providers", () => []);
  loft.answer("machines.templates", () => []);
  loft.answer("machines.list", () => [machine]);
});
afterAll(() => {
  vi.restoreAllMocks();
});

const says = (minutes: number) => `Goes to sleep at ${wakeTime(opened + minutes * MINUTE, opened)}`;
const menu = () => document.querySelector("[role=menu]")?.textContent ?? "";

it("says when a sandbox goes to sleep by the work in it, which the server tells nobody of", async () => {
  window.history.pushState(null, "", "/sandboxes");
  await app.sees(says(15));
  const asked = () => app.server.asked("machines.list").length;
  const before = asked();
  // Somebody has worked there since.
  machine = { ...machine, next: asleepAt(18) };
  vi.spyOn(Date, "now").mockReturnValue(opened + 3 * MINUTE);
  await app.press("More for tide-7f3a");
  await app.until("the time of now", () => menu().includes(says(18)));
  expect(asked()).toBe(before + 1);
});
