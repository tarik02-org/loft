import { expect, it } from "@effect/vitest";
import { fits, groupsOf } from "@loft/plugin/client/facets";

import { AccountId } from "../contract/Forge.ts";
import type { MyPull } from "../contract/Forge.ts";
import { ISSUE_FACETS, PULL_FACETS, searchedBy, unsaid } from "./facets.ts";
import { inOrder } from "./myFilter.ts";

const pull = (number: number, more: Partial<MyPull> = {}): MyPull => ({
  ref: { accountId: AccountId.make("ann"), repository: "acme/app", kind: "pull", number },
  url: "",
  title: `Change ${number}`,
  author: null,
  updatedAt: number,
  state: "open",
  labels: [],
  head: null,
  merging: "unknown",
  why: "other",
  ...more,
});
const ALL = [
  pull(1, { why: "own", checked: "failing", merging: "conflicts" }),
  pull(2, { why: "own", checked: "pending", state: "draft" }),
  pull(3, { why: "own", checked: null }),
  pull(4, { why: "asked", labels: [{ name: "bug", color: null }] }),
];
const numbers = (chosen: ReadonlyArray<string>) =>
  ALL.filter((one) => fits(PULL_FACETS, one, chosen)).map(({ ref }) => ref.number);

it("takes either of two for one thing, and both for two things", () => {
  expect(numbers([])).toEqual([1, 2, 3, 4]);
  expect(numbers(["checks failing", "checks pending"])).toEqual([1, 2]);
  expect(numbers(["checks failing", "checks pending", "state draft"])).toEqual([2]);
  expect(numbers(["author @me", "label bug"])).toEqual([]);
  // What a later version keeps hides nothing.
  expect(numbers(["tides high"])).toEqual([1, 2, 3, 4]);
});

it("counts what is left out only as its host has not said it, and not what has none", () => {
  expect(unsaid(PULL_FACETS, ALL, ["checks failing"])).toEqual([{ what: "checks", count: 1 }]);
  expect(unsaid(PULL_FACETS, ALL, ["checks failing", "state draft"])).toEqual([]);
  expect(unsaid(PULL_FACETS, ALL, ["state draft"])).toEqual([]);
});

it("searches a host by what was chosen, with the person by whom the account is", () => {
  const { by, unused } = searchedBy(
    PULL_FACETS,
    ["author ann", "author bob", "label good first issue", "merging conflicts", "state draft"],
    "ann",
  );
  expect(by).toEqual({ author: ["@me", "bob"], label: ["good first issue"], draft: ["draft"] });
  expect(unused).toEqual(["merge state"]);
});

const ofPulls = (...chosen: ReadonlyArray<string>) => searchedBy(PULL_FACETS, chosen, "ann");

it("says what no search can have, and not something else in its place", () => {
  expect(ofPulls("why asked")).toMatchObject({ by: { reviewer: ["@me"] }, unused: [] });
  expect(ofPulls("why asked", "why own")).toMatchObject({ by: {}, unused: ["reason"] });
  // It would be of either of them.
  expect(ofPulls("why own", "author bob")).toMatchObject({ by: { author: ["@me"] }, unused: ["author"] });
  expect(searchedBy(ISSUE_FACETS, ["why assigned"], "ann").nameOf("assignee")).toBe("reason");
});

it("has what changed last first, or last, or by repository", () => {
  const all = [
    { ref: { repository: "sea/web" }, updatedAt: 3 },
    { ref: { repository: "Acme/app" }, updatedAt: 1 },
    { ref: { repository: "acme/app" }, updatedAt: 2 },
  ];
  const times = (order: Parameters<typeof inOrder>[1]) => inOrder(all, order).map(({ updatedAt }) => updatedAt);
  expect([times("updated"), times("oldest"), times("repository")]).toEqual([
    [3, 2, 1],
    [1, 2, 3],
    [2, 1, 3],
  ]);
});

it("offers what there is, and keeps what was chosen once nothing has it any more", () => {
  const [labels] = groupsOf(
    PULL_FACETS.filter(({ id }) => id === "label"),
    ALL,
    ["label gone"],
  );
  expect(labels).toEqual({
    heading: "Label",
    options: [
      ["label bug", "bug"],
      ["label gone", "gone"],
    ],
  });
});
