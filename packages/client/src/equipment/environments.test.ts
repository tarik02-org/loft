import { EnvironmentId } from "@loft/domain/Environment";
import { wakeTime } from "@loft/utils/wallClock";
import { expect, it } from "vite-plus/test";

import { attachedIn, canAsk, environmentIn } from "#/equipment/environments.ts";
import { box } from "../testing/machineKit.ts";
import type { Computer } from "@loft/domain/Computer";
import { computerState, describeComputer } from "#/equipment/computers.ts";

const [own, made] = [EnvironmentId.make("own"), EnvironmentId.make("made")];
const environments = [
  { id: own, name: "nimbus", folder: "~/work" },
  { id: made, name: "box-1" },
];

it("asks one that Loft did not make at any time, and one that it made only while that is awake", () => {
  expect(canAsk(undefined)).toBe(true);
  expect(canAsk(box())).toBe(true);
  expect(canAsk(box({ state: "cold", wanted: "cold" }))).toBe(false);
  expect(canAsk(box({ wanted: "cold" }))).toBe(false);
  expect(canAsk(box({ isAway: true }))).toBe(false);
});

it("knows the name and the machine of an environment, and says so of one that is gone", () => {
  const asleep = box({ environmentId: made, state: "cold", wanted: "cold" });
  const lists = { environments, machines: [asleep], computers: [] };
  expect(environmentIn(lists, own)).toEqual({
    id: own,
    name: "nimbus",
    folder: "~/work",
    machine: undefined,
    computer: undefined,
    isTurnedOff: false,
    canBeAsked: true,
  });
  expect(environmentIn(lists, made)).toEqual({
    id: made,
    name: "box-1",
    folder: undefined,
    machine: asleep,
    computer: undefined,
    isTurnedOff: false,
    canBeAsked: false,
  });
  expect(environmentIn(lists, EnvironmentId.make("gone")).name).toBe("A deleted environment");
});

it("asks nothing of one that is turned off where Loft is deployed", () => {
  const lists = { environments: [{ id: own, name: "local", isTurnedOff: true as const }], machines: [], computers: [] };
  expect(environmentIn(lists, own)).toMatchObject({ isTurnedOff: true, canBeAsked: false });
});

it("has those of a project in the order in which all are listed", () => {
  expect(attachedIn(environments, [made, own])).toEqual(environments);
  expect(attachedIn(environments, [made, EnvironmentId.make("gone")])).toEqual([environments[1]]);
});

const NOON = new Date(2026, 11, 26, 12).getTime();
const laptop = (change: Partial<Computer> = {}): Computer => ({
  environmentId: own,
  key: "a key",
  system: "macos",
  arch: "aarch64",
  state: "Connected",
  seenAt: NOON,
  version: null,
  update: null,
  paused: null,
  trouble: null,
  tickets: [],
  rules: null,
  ...change,
});

// As the reader writes a time, which is not the same everywhere.
const AWAY = `Offline since ${wakeTime(NOON, NOON)}`;

it.each([
  { change: {}, word: "Connected", canBeAsked: true },
  { change: { paused: "here" }, word: "Paused", canBeAsked: false },
  { change: { state: "Away" }, word: AWAY, canBeAsked: false },
  // What was so when it was last there is not so for sure.
  { change: { state: "Away", paused: "loft", trouble: "No bubblewrap" }, word: AWAY, canBeAsked: false },
  { change: { trouble: "No bubblewrap" }, word: "Problem", canBeAsked: true },
  { change: { state: "Left" }, word: "Removed on the computer", canBeAsked: false },
] as const)("says of somebody's own computer: $word", ({ change, word, canBeAsked }) => {
  const computer = laptop(change);
  expect(computerState(computer, NOON + 3_600_000).word).toBe(word);
  expect(environmentIn({ environments, machines: [], computers: [computer] }, own)).toMatchObject({ canBeAsked });
  // Whatever agents have to wait for is explained.
  expect(describeComputer(computer) === undefined).toBe(word === "Connected");
});
