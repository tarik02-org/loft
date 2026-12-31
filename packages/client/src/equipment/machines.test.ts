import { ProviderId } from "@loft/domain/Template";
import { expect, it } from "vite-plus/test";

import {
  canWake,
  describeMachine,
  describePart,
  endsSoon,
  isAwake,
  linksGo,
  machineState,
  nextOf,
  waysWith,
} from "#/equipment/machines.ts";
import { box } from "../testing/machineKit.ts";

const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 24, 12, 0).getTime();

it("says what a machine does, also while it is on its way to something else", () => {
  const words = (
    [
      { state: "requested" },
      {},
      { wanted: "cold" },
      { state: "cold", wanted: "cold" },
      { state: "cold" },
      { state: "archived", wanted: "archived" },
      { state: "archived" },
      { state: "cold", wanted: "deleted" },
      { state: "lost", wanted: "cold", problem: "It is gone" },
      { state: "requested", problem: "No such image" },
    ] as const
  ).map((change) => machineState(box(change)).word);
  expect(words).toEqual([
    "Creating",
    "Awake",
    "Going to sleep",
    "Asleep",
    "Waking up",
    "Archived",
    "Restoring",
    "Deleting",
    "Lost",
    "Not created",
  ]);
});

it("offers to wake one that sleeps or did not start, and none that is to be deleted", () => {
  const offered = (
    [
      { state: "cold", wanted: "cold" },
      { state: "archived", wanted: "archived" },
      { state: "requested", problem: "No such image" },
      {},
      { state: "cold" },
      { state: "lost", wanted: "cold", problem: "It is gone" },
      { state: "cold", wanted: "deleted" },
      { state: "cold", wanted: "deleted", problem: "Its provider does not answer" },
    ] as const
  ).map((change) => canWake(box(change)));
  expect(offered).toEqual([true, true, true, false, false, false, false, false]);
});

it("offers a terminal only for sandboxes that are not archived, deleted, lost, failed or away", () => {
  const offered = (
    [
      {},
      { state: "cold", wanted: "cold" },
      { state: "cold", wanted: "hot" },
      { state: "requested", wanted: "hot" },
      { state: "requested", wanted: "hot", problem: "No such image" },
      { state: "archived", wanted: "archived" },
      { state: "cold", wanted: "archived" },
      { state: "cold", wanted: "deleted" },
      { state: "deleted", wanted: "deleted" },
      { state: "lost", wanted: "cold", problem: "It is gone" },
      { isAway: true },
    ] as const
  ).map((change) => waysWith(box(change), NOW).canTerminal);
  expect(offered).toEqual([true, true, true, true, false, false, false, false, false, false, false]);
});

it("says that one is away before all else, and by which plugin", () => {
  const away = box({
    isAway: true,
    state: "cold",
    wanted: "cold",
    spec: { ...box().spec, provider: ProviderId.make("microsandbox:1") },
  });
  expect(machineState(away).word).toBe("Unavailable");
  expect(describeMachine(away, NOW)).toContain("(microsandbox) is off or not running");
  expect(describeMachine({ ...away, whyAway: "nimbus hasn't answered since noon" }, NOW)).toBe(
    "nimbus hasn't answered since noon.",
  );
  const off = { ...away, isOff: true as const };
  expect(machineState(off).word).toBe("Turned off");
  expect(describeMachine(off, NOW)).toBe("Its sandbox provider is turned off. The sandbox stays as it is until then.");
  expect(isAwake(box({ isAway: true }))).toBe(false);
  expect(isAwake(box())).toBe(true);
});

it("tells before a machine sleeps whether its programs live through it", () => {
  const next = { state: "cold", at: NOW + HOUR } as const;
  expect(describeMachine(box({ next }), NOW)).toContain("Its programs continue when it wakes");
  expect(describeMachine(box({ next, keepsPrograms: false }), NOW)).toContain("Its programs stop then");
  expect(describeMachine(box({ next: { state: "archived", at: NOW + HOUR } }), NOW)).toMatch(
    /^Will be archived at .*stop then/,
  );
});

it("says in a row only what becomes of a machine next, and why it does not get where it should", () => {
  const next = { state: "cold", at: NOW + HOUR } as const;
  expect(nextOf(box({ next }), NOW)).toMatch(/^Goes to sleep at \S+( [AP]M)?$/);
  expect(nextOf(box({ next, heldUntil: NOW + 2 * HOUR }), NOW)).toMatch(/^Kept awake until \S+( [AP]M)?$/);
  // On its way there is nothing to say beside its state.
  expect(nextOf(box({ state: "requested", next }), NOW)).toBe("");
  expect(nextOf(box({ state: "requested", problem: "No such image" }), NOW)).toBe("No such image");
});

it("tells what is left of a machine in its archive, and warns a day before nothing is", () => {
  const archived = (at: number) =>
    box({ state: "archived", wanted: "archived", next: { state: "deleted", at: NOW + at } });
  expect(describeMachine(archived(HOUR), NOW)).toContain("Only ~/work, /srv is kept");
  const early = { ...archived(HOUR), isEarly: true as const };
  expect(describeMachine(early, NOW)).toMatch(/^Archived to make room on its server\. Only/);
  expect(nextOf(early, NOW)).toMatch(/^Archived to make room · Will be deleted/);
  expect(nextOf({ ...early, next: null }, NOW)).toBe("Archived to make room");
  expect(endsSoon(archived(23 * HOUR), NOW)).toBe(true);
  expect(endsSoon(archived(25 * HOUR), NOW)).toBe(false);
  expect(endsSoon(box({ next: { state: "cold", at: NOW + HOUR } }), NOW)).toBe(false);
});

it("does not say that nothing is lost with an environment while nobody knows", () => {
  expect(linksGo(0)).toBe("");
  expect(linksGo(2)).toContain("2 files");
  expect(linksGo(undefined)).toContain("can no longer be opened");
});

it("tells two builds apart that have the same tag", () => {
  const spec = {
    provider: ProviderId.make("p"),
    image: `box:1@sha256:${"a".repeat(64)}`,
    cpus: 1,
    memoryMb: 1024,
    setup: "",
    folders: ["~/work"],
    retention: {},
  } as const;
  const other = (image: string) => describePart("image", spec, { ...spec, image });
  expect(other(`box:2@sha256:${"b".repeat(64)}`)).toBe("Image box:1 → box:2");
  expect(other(`box:1@sha256:${"b".repeat(64)}`)).toBe("Image box@aaaaaaaaaaaa → box@bbbbbbbbbbbb");
});
