import { expect, it } from "vite-plus/test";

import { fitted, kindOf, planFor } from "../src/start/plan.ts";
import type { Part, Plan } from "../src/start/plan.ts";

const SIDE: Part = ["ground", 0, 0, 200, 800, 0, 0, 0];
const TITLE: Part = ["words", 20, 40, 90, 8, 3, 0, null];
const WORDS: Part = ["words", 300, 100, 400, 8, 3, 1, null];
const FIELD: Part = ["frame", 300, 700, 600, 80, 8, 1, 1];
const planOf = (path: string, { isPhone = false, isDark = false } = {}): Plan => ({
  path,
  isPhone,
  isDark,
  width: 1000,
  height: 800,
  side: isPhone ? 0 : 200,
  colors: ["white", "gray"],
  parts: [SIDE, TITLE, WORDS, FIELD],
});
const wide = (path: string) => ({ path, isPhone: false, isDark: false });

it("draws a page as it was left, on the same kind of window and in the same mode", () => {
  const [one, two] = [planOf("/threads/one"), planOf("/threads/two")];
  const [phone, dark] = [planOf("/threads/one", { isPhone: true }), planOf("/threads/one", { isDark: true })];
  const plans = [one, two, phone, dark];
  expect(planFor(plans, wide("/threads/two"))).toBe(two);
  expect(planFor(plans, { ...wide("/threads/one"), isPhone: true })).toBe(phone);
  expect(planFor(plans, { ...wide("/threads/one"), isDark: true })).toBe(dark);
});

it("has what is around another page for one that was not opened before, and leaves the page to its own outline", () => {
  const plans = [planOf("/environments"), planOf("/threads/one", { isPhone: true })];
  expect(planFor(plans, wide("/threads/new"))).toMatchObject({ side: 200, parts: [SIDE, TITLE] });
  // Nothing is around a page of a phone.
  expect(planFor(plans, { ...wide("/threads/new"), isPhone: true })).toBeUndefined();
  expect(planFor(plans, { ...wide("/threads/new"), isDark: true })).toBeUndefined();
  expect(planFor([], wide("/"))).toBeUndefined();
});

it("knows what stands at an address", () => {
  expect(["/", "/threads", "/threads/one", "/projects/tides"].map((path) => kindOf(path, false))).toEqual([
    "start",
    "start",
    "thread",
    "thread",
  ]);
  expect(["/", "/threads", "/threads/one", "/settings/all"].map((path) => kindOf(path, true))).toEqual([
    "list",
    "list",
    "thread",
    "settings",
  ]);
  for (const path of ["/environments", "/projects", "/projects/tides/about", "/settings/models"]) {
    expect(kindOf(path, true)).toBe("page");
  }
});

it("keeps what is around the page in a window of another size, and gives the page the rest", () => {
  const plan = planOf("/threads/one");
  expect(fitted(plan, { width: 1000, height: 800 })).toEqual(plan.parts);
  expect(fitted(plan, { width: 600, height: 1000 })).toEqual([
    // It goes down to the end of the window, and the field stays at that end.
    ["ground", 0, 0, 200, 1000, 0, 0, 0],
    TITLE,
    ["words", 250, 100, 200, 8, 3, 1, null],
    ["frame", 250, 900, 300, 80, 8, 1, 1],
  ]);
});
