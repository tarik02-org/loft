import { expect, it } from "vite-plus/test";

import { AccountId } from "../contract/Forge.ts";
import type { PullState, Stack } from "../contract/Forge.ts";
import { mergeConfirmLabel, mergeSheetHeading, mergeTriggerLabel, stackTotalOf } from "./merging.ts";

const refOf = (number: number) => ({
  accountId: AccountId.make("ann"),
  repository: "acme/app",
  kind: "pull" as const,
  number,
});

const stackOf = (position: number, states: ReadonlyArray<PullState>): Stack => ({
  id: 1,
  position,
  size: states.length,
  base: "main",
  layers: states.map((state, index) => ({
    number: index + 1,
    title: `Part ${index + 1}`,
    state,
    head: `part-${index + 1}`,
    checked: null,
  })),
});

it("uses plain Merge labels for a non-stacked pull request", () => {
  const pull = { ref: refOf(1), base: "main" };

  expect(stackTotalOf(pull)).toBeUndefined();
  expect(mergeTriggerLabel(pull)).toBe("Merge…");
  expect(mergeSheetHeading(pull)).toBe("Merge into main");
  expect(mergeConfirmLabel(pull, "squash")).toBe("Squash and merge");
});

it("uses plain Merge labels for the bottom-most open pull request in a stack", () => {
  const pull = { ref: refOf(1), base: "main", stack: stackOf(1, ["open", "open"]) };

  expect(stackTotalOf(pull)).toBeUndefined();
  expect(mergeTriggerLabel(pull)).toBe("Merge…");
  expect(mergeSheetHeading(pull)).toBe("Merge into main");
  expect(mergeConfirmLabel(pull, "merge")).toBe("Merge");
});

it("labels stack merges with the total open pull request count on upper layers", () => {
  const pull = { ref: refOf(2), base: "part-1", stack: stackOf(2, ["open", "open"]) };

  expect(stackTotalOf(pull)).toBe(2);
  expect(mergeTriggerLabel(pull)).toBe("Merge stack (2)…");
  expect(mergeSheetHeading(pull)).toBe("Merge stack (2) into main");
  expect(mergeConfirmLabel(pull, "squash")).toBe("Squash and merge stack (2)");
  expect(mergeConfirmLabel(pull, "merge")).toBe("Merge stack (2)");
  expect(mergeConfirmLabel(pull, "rebase")).toBe("Rebase and merge stack (2)");
});

it("falls back to plain Merge labels when only one open pull request remains in the stack", () => {
  const pull = { ref: refOf(2), base: "main", stack: stackOf(2, ["merged", "open"]) };

  expect(stackTotalOf(pull)).toBeUndefined();
  expect(mergeTriggerLabel(pull)).toBe("Merge…");
  expect(mergeSheetHeading(pull)).toBe("Merge into main");
  expect(mergeConfirmLabel(pull, "squash")).toBe("Squash and merge");
});
