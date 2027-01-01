import { expect, it } from "vite-plus/test";

import { AccountId, inStacks, stackMergeTarget, unstacksToo } from "./Forge.ts";
import type { PullState, StackPlace } from "./Forge.ts";

const pull = (number: number, stack?: StackPlace, repository = "acme/app") => ({
  ref: { accountId: AccountId.make("ann"), repository, kind: "pull" as const, number },
  stack,
});
const at = (position: number, id = 1): StackPlace => ({ id, position, size: 3 });

it("puts those of a stack together from the lowest up, where the first of them was", () => {
  const all = [
    pull(9),
    pull(3, at(3)),
    pull(8),
    pull(1, at(1)),
    // Of another repository, and another stack.
    pull(5, at(1), "acme/lib"),
    pull(7, at(1, 2)),
    pull(2, at(2)),
  ];
  expect(inStacks(all, (one) => one).map(({ ref }) => ref.number)).toEqual([9, 1, 2, 3, 8, 5, 7]);
});

it("names the open ones that leave a stack with one", () => {
  const states: ReadonlyArray<PullState> = ["merged", "open", "draft", "open"];
  const layers = states.map((state, index) => ({ number: index + 1, title: "", state, head: "", checked: null }));
  const { ref } = pull(3);
  expect(unstacksToo({ ref, stack: { ...at(3), base: "main", layers } }, ({ number }) => `#${number}`)).toBe(
    "Takes #2 and #4 out of the stack too",
  );
});

const stackWith = (states: ReadonlyArray<PullState>) => ({
  ...at(1),
  base: "main",
  layers: states.map((state, index) => ({
    number: index + 1,
    title: `Part ${index + 1}`,
    state,
    head: "",
    checked: null,
  })),
});

it("finds the topmost open layer and count when at least two layers are open", () => {
  expect(stackMergeTarget(stackWith(["merged", "open", "open"]))).toEqual({
    top: expect.objectContaining({ number: 3 }),
    count: 2,
  });
  expect(stackMergeTarget(stackWith(["open", "draft", "closed"]))).toEqual({
    top: expect.objectContaining({ number: 2 }),
    count: 2,
  });
  expect(stackMergeTarget(stackWith(["merged", "open"]))).toBeUndefined();
  expect(stackMergeTarget(stackWith(["merged", "closed"]))).toBeUndefined();
});
