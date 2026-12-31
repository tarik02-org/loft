import { layersOf, machineSettings, resolve } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import { USUAL } from "@loft/domain/Retention";
import { expect, it } from "vite-plus/test";

import { nextOf } from "./retention.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const START = 1_800_000_000_000;

const record = {
  state: "hot",
  wanted: "hot",
  leaving: null,
  kept: false,
  since: START,
  lastActiveAt: START,
  heldUntil: null,
} as const;
const both = { suspend: true, keepsDisk: true };

it("sends a machine from one state to the next after the times that were agreed on", () => {
  expect(nextOf(record, USUAL, both)).toEqual({ state: "cold", at: START + 15 * MINUTE });
  expect(nextOf({ ...record, state: "cold", wanted: "cold" }, USUAL, both)).toEqual({
    state: "archived",
    at: START + 3 * DAY,
  });
  expect(nextOf({ ...record, state: "archived", wanted: "archived" }, USUAL, both)).toEqual({
    state: "deleted",
    at: START + 30 * DAY,
  });
});

it("archives at once what its provider cannot keep asleep", () => {
  expect(nextOf(record, USUAL, { suspend: false, keepsDisk: false })?.state).toBe("archived");
  expect(nextOf(record, USUAL, { suspend: false, keepsDisk: true })?.state).toBe("cold");
});

it("waits for as long as a person holds it, and never deletes one that is kept", () => {
  const until = START + 2 * DAY;
  expect(nextOf({ ...record, heldUntil: until }, USUAL, both)?.at).toBe(until);
  expect(nextOf({ ...record, heldUntil: START - DAY }, USUAL, both)?.at).toBe(START + 15 * MINUTE);
  expect(nextOf({ ...record, state: "archived", wanted: "archived", kept: true }, USUAL, both)).toBeNull();
});

it("leaves alone what is on its way, and takes zero for never", () => {
  expect(nextOf({ ...record, wanted: "cold" }, USUAL, both)).toBeNull();
  expect(nextOf({ ...record, leaving: "stopping" }, USUAL, both)).toBeNull();
  expect(nextOf(record, { ...USUAL, coolAfterMinutes: 0 }, both)).toBeNull();
});

const place = (name: string, settings: Settings) => ({ id: name, name, settings });

it("takes each number from the narrowest place that says it, and a template's before all", () => {
  const settings = resolve(
    layersOf(
      { machines: { atOnce: 5, coolAfterMinutes: 30 } },
      place("Work", { machines: { coolAfterMinutes: 60, archiveAfterDays: 7 } }),
      [place("Site", { machines: { archiveAfterDays: 1 } })],
    ),
  );
  expect(machineSettings(settings, { deleteAfterDays: 2, coolAfterMinutes: 5 })).toEqual({
    coolAfterMinutes: 5,
    archiveAfterDays: 1,
    deleteAfterDays: 2,
    longestRunHours: 4,
    atOnce: 5,
  });
});
