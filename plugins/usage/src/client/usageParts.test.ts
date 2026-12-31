import { ModelId } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import { NOTHING_SPENT } from "@loft/domain/Usage";
import { expect, it } from "vite-plus/test";

import type { DaySpent } from "../SpentRpcs.ts";
import { eachDay, partsBy, partsByTree } from "./usageParts.ts";

const day = (name: string, model: string, cost: number | null, unpriced = 0): DaySpent => ({
  ...NOTHING_SPENT,
  day: name,
  model: ModelId.make(model),
  projectId: null,
  input: 100,
  cost,
  unpriced,
});

it("adds up by model, the dearest first, and has the days without anything too", () => {
  const spent = [
    day("2026-12-23", "a", 1),
    day("2026-12-25", "a", 1),
    day("2026-12-25", "b", 5),
    day("2026-12-25", "c", null, 100),
  ];
  expect(partsBy(spent, ({ model }) => model).map(({ name, spent: { cost } }) => [name, cost])).toEqual([
    ["b", 5],
    ["a", 2],
    ["c", null],
  ]);
  expect(eachDay(spent, "2026-12-25", 4).map(({ name, spent: { cost } }) => [name, cost])).toEqual([
    ["2026-12-22", null],
    ["2026-12-23", 1],
    ["2026-12-24", null],
    ["2026-12-25", 6],
  ]);
});

const of = (projectId: ProjectId | null, cost: number) => ({ ...day("2026-12-25", "a", cost), projectId });

it("adds up by the project at the top, with what each one inside took", () => {
  const [api, billing, deep, web] = ["api", "billing", "deep", "web"].map((id) => ProjectId.make(id));
  if (!api || !billing || !deep || !web) {
    throw new Error("Not all have an ID");
  }
  const projects = [
    { id: api, parentId: null, name: "API" },
    { id: billing, parentId: api, name: "Billing" },
    { id: deep, parentId: billing, name: "Refunds" },
    { id: web, parentId: null, name: "Web" },
  ];
  const parts = partsByTree([of(api, 1), of(billing, 2), of(deep, 4), of(web, 5), of(null, 6)], projects);
  expect(
    parts.map(({ name, spent, inside }) => [name, spent.cost, inside.map((one) => [one.name, one.spent.cost])]),
  ).toEqual([
    [
      "API",
      7,
      [
        ["Billing / Refunds", 4],
        ["Billing", 2],
        ["Itself", 1],
      ],
    ],
    ["Projects by themselves", 6, []],
    ["Web", 5, []],
  ]);
});

it("keeps projects apart that are called the same", () => {
  const [one, other, inside] = ["one", "other", "inside"].map((id) => ProjectId.make(id));
  if (!one || !other || !inside) {
    throw new Error("Not all have an ID");
  }
  const projects = [
    { id: one, parentId: null, name: "Site" },
    { id: other, parentId: null, name: "Site" },
    { id: inside, parentId: one, name: "Itself" },
  ];
  const parts = partsByTree([of(one, 1), of(other, 2), of(inside, 4)], projects);
  expect(
    parts.map(({ name, spent, inside: those }) => [name, spent.cost, those.map((part) => part.spent.cost)]),
  ).toEqual([
    ["Site", 5, [4, 1]],
    ["Site", 2, []],
  ]);
  expect(new Set(parts.map(({ key }) => key)).size).toBe(2);
});
