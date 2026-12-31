import { ProjectId } from "@loft/domain/Project";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { docks } from "#/dock/docks.ts";

// Projects that were just left go on for a while: the last three, and none for longer than five minutes.

const MINUTE = 60_000;
const address = (name: string) => ({
  projectId: ProjectId.make(name),
  threadId: undefined,
  draft: false,
  file: undefined,
});
const show = (name: string) => {
  docks.show(address(name));
};
const awake = () => docks.store.getState().awake;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  docks.hide();
  docks.keepOnly(() => false);
  vi.useRealTimers();
});

it("goes on with the last three, and not with the one that is shown", () => {
  for (const name of ["tides", "harbour", "lights", "ferries", "piers"]) {
    show(name);
  }
  expect(awake()).toEqual(["ferries", "lights", "harbour", "tides"]);
  vi.advanceTimersByTime(1000);
  expect(awake()).toEqual(["ferries", "lights", "harbour"]);
  show("lights");
  expect(awake()).toEqual(["piers", "ferries", "harbour"]);
  expect(docks.isShown(ProjectId.make("lights"))).toBe(true);
  expect(docks.isShown(ProjectId.make("piers"))).toBe(false);
});

it("lets each sleep some minutes after it was left, and counts anew for one that was shown again", () => {
  show("tides");
  show("harbour");
  vi.advanceTimersByTime(3 * MINUTE);
  show("lights");
  vi.advanceTimersByTime(2 * MINUTE);
  expect(awake()).toEqual(["harbour"]);
  show("harbour");
  expect(awake()).toEqual(["lights"]);
  vi.advanceTimersByTime(4 * MINUTE);
  show("lights");
  vi.advanceTimersByTime(4 * MINUTE);
  expect(awake()).toEqual(["harbour"]);
  vi.advanceTimersByTime(MINUTE);
  expect(awake()).toEqual([]);
});

it("goes on making one ready where the address of the one that is shown is said anew", () => {
  const stop = docks.follow();
  show("tides");
  const leave = docks.prepare(address("harbour"));
  expect(docks.comes(address("tides"))).toBeUndefined();
  expect(docks.store.getState().coming).toBe("harbour");
  leave();
  expect(docks.store.getState().coming).toBeUndefined();
  stop();
});

it("goes on with none that is gone, and with the last one where none is shown", () => {
  show("tides");
  show("harbour");
  docks.hide();
  expect(awake()).toEqual(["harbour", "tides"]);
  docks.keepOnly((id) => id === "tides");
  expect(awake()).toEqual(["tides"]);
});
