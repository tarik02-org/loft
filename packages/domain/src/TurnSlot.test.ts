import { expect, it } from "vite-plus/test";

import { ModelId } from "./Model.ts";
import { givenSlots, inTheWay, SUBAGENTS_AT_ONCE } from "./TurnSlot.ts";
import type { SlotOfThread, TurnLimits } from "./TurnSlot.ts";

const OPUS = ModelId.make("gateway/opus");
const SOL = ModelId.make("gateway/sol");
const ELSEWHERE = ModelId.make("another/opus");

const slot = (id: string, more: Partial<SlotOfThread> = {}): SlotOfThread => ({
  id,
  parentId: null,
  model: OPUS,
  state: "waits",
  turnFor: "others",
  since: 0,
  ...more,
});
const working = (id: string, more: Partial<SlotOfThread> = {}) => slot(id, { ...more, state: "works" });
const limited = (limits: TurnLimits) => (provider: string) => (provider === "gateway" ? limits : undefined);
const one = limited({ all: 1, models: {} });

const noLimits = () => undefined;

it("lets all work where no limit is set, and only so many where one is", () => {
  const all = [working("a"), slot("b"), slot("c", { since: 1 }), slot("d", { model: ELSEWHERE })];
  expect(givenSlots(all, () => undefined)).toEqual(["b", "d", "c"]);
  expect(givenSlots(all, limited({ all: 2, models: {} }))).toEqual(["b", "d"]);
  expect(givenSlots(all, one)).toEqual(["d"]);
});

it("takes one that comes back first, then the person's, then the one that has waited the longest", () => {
  const all = [
    slot("late", { since: 5 }),
    slot("early", { since: 1 }),
    slot("mine", { since: 9, turnFor: "person" }),
    slot("back", { since: 10, turnFor: "back" }),
  ];
  const order: Array<string> = [];
  for (let left = all; left.length > 0; left = left.filter(({ id }) => !order.includes(id))) {
    order.push(...givenSlots(left, one));
  }
  expect(order).toEqual(["back", "mine", "early", "late"]);
});

it("frees the slot of a turn whose calls take long, so that what it waits for can begin", () => {
  const child = slot("child", { parentId: "parent" });
  expect(givenSlots([working("parent"), child], one)).toEqual([]);
  expect(givenSlots([slot("parent", { state: "rests" }), child], one)).toEqual(["child"]);
});

it("counts a model apart, and lets others past one that waits for it", () => {
  const models = limited({ all: 3, models: { opus: 1 } });
  const all = [working("a"), slot("b"), slot("c", { since: 1, model: SOL })];
  expect(givenSlots(all, models)).toEqual(["c"]);
  expect(inTheWay(slot("b"), all, models)).toEqual({ by: "model", most: 1, atWork: ["a"] });
});

it("has no more than five subagents of one thread in a turn, also while their calls take long", () => {
  const five = Array.from({ length: SUBAGENTS_AT_ONCE }, (_, index) =>
    slot(`${index}`, { parentId: "parent", state: index === 0 ? "rests" : "works" }),
  );
  const sixth = slot("sixth", { parentId: "parent" });
  expect(inTheWay(sixth, five, noLimits)).toMatchObject({ by: "subagents", most: 5 });
  expect(givenSlots([...five, sixth, slot("other", { parentId: "another" })], noLimits)).toEqual(["other"]);
  expect(givenSlots([...five.slice(1), sixth], noLimits)).toEqual(["sixth"]);
  // One of the five is back from its calls, and was never away.
  const back = slot("0", { parentId: "parent", turnFor: "back" });
  expect(givenSlots([back, ...five.slice(1), sixth], noLimits)).toEqual(["0"]);
});
