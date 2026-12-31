import { expect, it } from "vite-plus/test";

import { pinnedAs, pinsOf, withPinAt } from "#/projects/pins.ts";
import { snoozeOptions } from "#/waking/snooze.ts";

it("puts a pinned one, or a new one, where it was let go of", () => {
  const pins = ["a", "b", "c", "d"];
  expect(withPinAt(pins, "a", { id: "c", after: true })).toEqual(["b", "c", "a", "d"]);
  expect(withPinAt(pins, "d", { id: "a", after: false })).toEqual(["d", "a", "b", "c"]);
  expect(withPinAt(pins, "b", "end")).toEqual(["a", "c", "d", "b"]);
  expect(withPinAt(pins, "b", { id: "b", after: true })).toEqual(pins);
  expect(withPinAt(pins, "new", { id: "b", after: false })).toEqual(["a", "new", "b", "c", "d"]);
  expect(withPinAt([], "new", "end")).toEqual(["new"]);
});

const options = (month: number, day: number, hour: number, minute: number) =>
  snoozeOptions(new Date(2026, month - 1, day, hour, minute).getTime()).map(({ label, until }) => {
    const date = new Date(until);
    return `${label}: ${date.getMonth() + 1}-${date.getDate()} ${date.getHours()}:${date.getMinutes()}`;
  });

it("offers times that are still to come, by the clock on the wall", () => {
  // A Thursday.
  expect(options(12, 24, 10, 30)).toEqual([
    "In an hour: 12-24 11:30",
    "This evening: 12-24 18:0",
    "Tomorrow: 12-25 9:0",
    "Next week: 12-28 9:0",
  ]);
  // Sunday evening: tomorrow is next week, and the evening is here.
  expect(options(12, 27, 19, 0)).toEqual(["In an hour: 12-27 20:0", "Tomorrow: 12-28 9:0"]);
  // Monday: next week is the next one.
  expect(options(12, 28, 17, 0)).toEqual(["In an hour: 12-28 18:0", "Tomorrow: 12-29 9:0", "Next week: 1-4 9:0"]);
});

it("shows projects as they are once only some of them are pinned", () => {
  const all = [
    { id: "a", pin: 2 },
    { id: "b", pin: null },
    { id: "c", pin: 1 },
  ];
  expect(pinsOf(all)).toEqual(["c", "a"]);
  expect(pinnedAs(all, ["b", "c"])).toEqual([
    { id: "a", pin: null },
    { id: "b", pin: 1 },
    { id: "c", pin: 2 },
  ]);
});
