import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { alwaysThinks } from "./alwaysThinks.ts";
import { ClaudeOptions, FORMER_OPTIONS, readClaudeOptions } from "./options.ts";

it.effect("reads what profiles have from before, and offers that to nobody", () =>
  Effect.gen(function* () {
    const former = { thinking: "off", window: 200_000 };
    expect(yield* readClaudeOptions({ ...former, prompt: "claudeCode" })).toEqual({ ...former, prompt: "claudeCode" });
    expect(FORMER_OPTIONS).toEqual(Object.keys(former));
    expect(Object.keys(ClaudeOptions.fields).filter((name) => FORMER_OPTIONS.includes(name))).toEqual([]);
  }),
);

it("knows which models think also when they are told not to", () => {
  const always = ["claude-fable-5", "pier/claude-opus-5-6", "claude-haiku-5.5"];
  const never = ["claude-opus-5", "claude-sonnet-4-6", "claude-haiku-4-5", "claude-opus-5-20261001", "gpt-6-sol"];
  expect(always.filter(alwaysThinks)).toEqual(always);
  expect(never.filter(alwaysThinks)).toEqual([]);
});
