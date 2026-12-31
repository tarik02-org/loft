import { PluginId } from "@loft/domain/Plugin";
import { expect, it } from "vite-plus/test";

import { keptAfter as keptOf, LONGEST } from "../src/plugins/keeping.ts";
import type { Kept } from "../src/plugins/keeping.ts";

const tab = (key: string) => ({ key, address: { plugin: PluginId.make("tides"), tab: "chart", params: key } });
const keysOf = (all: ReadonlyArray<Kept>) => all.map(({ key }) => key);

const MOST = 3;
const keptAfter = (before: ReadonlyArray<Kept>, looked: Parameters<typeof keptOf>[1], now: number) =>
  keptOf(before, looked, now, MOST);

/** Looks at one after the other, a second each. */
const visit = (...keys: ReadonlyArray<string>) =>
  keys.reduce<ReadonlyArray<Kept>>((before, key, index) => keptAfter(before, [tab(key)], index * 1000), []);

it("keeps what somebody has looked at until they were away for too long", () => {
  const left = keptAfter(visit("one"), [], 1000);
  expect(keysOf(keptAfter(left, [], 1000 + LONGEST - 1))).toEqual(["one"]);
  expect(keptAfter(left, [], 1000 + LONGEST)).toEqual([]);
  // Coming back begins the time anew.
  const back = keptAfter(keptAfter(left, [tab("one")], LONGEST), [], LONGEST + 1000);
  expect(keysOf(keptAfter(back, [], 1000 + LONGEST))).toEqual(["one"]);
});

it("lets go of those that were left first once there are too many, and never of one in sight", () => {
  const many = Array.from({ length: MOST + 2 }, (_, index) => `${index}`);
  expect(keysOf(visit(...many))).toEqual(many.slice(1));
  expect(keysOf(visit(...many, "1"))).toEqual(many.slice(1));
  const all = many.map(tab);
  expect(keysOf(keptAfter([], all, 0))).toEqual(many);
  expect(keptAfter(keptAfter([], all, 0), [], 1000)).toHaveLength(MOST);
});
