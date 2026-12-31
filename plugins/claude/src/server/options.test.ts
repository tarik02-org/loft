import { expect, it } from "@effect/vitest";

import { alwaysThinks } from "./alwaysThinks.ts";

it("knows which models think also when they are told not to", () => {
  const always = ["claude-fable-5", "pier/claude-opus-5-6", "claude-haiku-5.5"];
  const never = ["claude-opus-5", "claude-sonnet-4-6", "claude-haiku-4-5", "claude-opus-5-20261001", "gpt-6-sol"];
  expect(always.filter(alwaysThinks)).toEqual(always);
  expect(never.filter(alwaysThinks)).toEqual([]);
});
