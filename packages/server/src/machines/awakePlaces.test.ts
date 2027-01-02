import { EnvironmentId } from "@loft/domain/Environment";
import type { AwakeShare } from "@loft/domain/Settings";
import { ProviderId } from "@loft/domain/Template";
import type { AwakeLimits } from "@loft/plugin/server/EnvironmentProvider";
import { expect, it } from "@effect/vitest";

import { inLine, inTheWay, neverFits } from "./awakePlaces.ts";
import type { Wish } from "./awakePlaces.ts";

const GB = 1024;
const [NIMBUS, CIRRUS] = [ProviderId.make("nimbus"), ProviderId.make("cirrus")];
const share = (id: string, most: number): AwakeShare => {
  const place = { kind: "project", id, name: id } as const;
  return { place, source: place, most };
};
const wish = (name: string, more: Partial<Wish> = {}): Wish => ({
  id: EnvironmentId.make(name),
  provider: NIMBUS,
  cpus: 2,
  memoryMb: 4 * GB,
  inside: [],
  shares: [],
  ...more,
});
const tagsOf = (...given: Parameters<typeof inTheWay>) => inTheWay(...given).map(({ _tag }) => _tag);

it("counts what is awake on the same server alone, by number, CPUs and memory", () => {
  const awake = [wish("a"), wish("b"), wish("c", { provider: CIRRUS })];
  const limits = { sandboxes: 3, cpus: 6, memoryMb: 12 * GB };
  expect(tagsOf(wish("d"), awake, limits)).toEqual([]);
  expect(tagsOf(wish("d", { memoryMb: 5 * GB }), awake, limits)).toEqual(["Memory"]);
  expect(tagsOf(wish("d"), [...awake, wish("e")], limits)).toEqual(["Cpus", "Memory", "Sandboxes"]);
  // One that is awake already is no further one.
  expect(tagsOf(wish("a", { memoryMb: 8 * GB }), awake, limits)).toEqual([]);
});

it("counts only what is inside of a zone or project for its share, wherever that is awake", () => {
  const awake = [wish("a", { inside: ["zone", "pier"], provider: CIRRUS }), wish("b", { inside: ["zone"] }), wish("c")];
  const inside = ["zone", "pier"];
  expect(tagsOf(wish("d", { inside, shares: [share("zone", 3), share("pier", 2)] }), awake)).toEqual([]);
  expect(inTheWay(wish("d", { inside, shares: [share("zone", 2), share("pier", 2)] }), awake)).toMatchObject([
    { _tag: "Share", place: { id: "zone" }, all: 3, most: 2 },
  ]);
});

it("lets a large one be there alone where only what is usual says otherwise", () => {
  const large = wish("large", { memoryMb: 8 * GB });
  expect(tagsOf(large, [], { usualMemoryMb: 6 * GB })).toEqual([]);
  expect(tagsOf(large, [wish("a")], { usualMemoryMb: 6 * GB })).toEqual(["UsualMemory"]);
  expect(neverFits(large, { usualMemoryMb: 6 * GB })).toBe(false);
  expect(neverFits(large, { memoryMb: 6 * GB })).toBe(true);
});

const given = (
  wishes: ReadonlyArray<Wish>,
  awake: ReadonlyArray<Wish>,
  limits: Readonly<Record<string, AwakeLimits>>,
) =>
  inLine(
    wishes.map((one) => ({ wish: one })),
    awake,
    (id) => limits[id],
  ).given.map((one) => one.wish.id);

it("gives places in the order of the line, and keeps room for a large one that came first", () => {
  const limits = { nimbus: { memoryMb: 12 * GB }, cirrus: { sandboxes: 1 } };
  const line = [
    wish("large", { memoryMb: 8 * GB }),
    wish("small"),
    wish("elsewhere", { provider: CIRRUS }),
    wish("too late", { provider: CIRRUS }),
  ];
  expect(given(line, [], limits)).toEqual(["large", "small", "elsewhere"]);
  // There would be room for the small one, which the large one needs too.
  expect(given(line, [wish("a", { memoryMb: 8 * GB })], limits)).toEqual(["elsewhere"]);
});

it("lets others pass one whose project has enough awake, and tells one that never fits", () => {
  const pier = { inside: ["pier"], shares: [share("pier", 1)] };
  const awake = [wish("a", pier)];
  const line = [wish("of the pier", pier), wish("other"), wish("huge", { memoryMb: 64 * GB }), wish("last")];
  expect(given(line, awake, { nimbus: { sandboxes: 2, memoryMb: 32 * GB } })).toEqual(["other", "huge"]);
});
