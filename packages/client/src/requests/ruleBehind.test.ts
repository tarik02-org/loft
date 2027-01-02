import { levelNamed } from "@loft/domain/Level";
import type { Line, Speaker, Thing } from "@loft/domain/Permission";
import { PolicyId } from "@loft/domain/Policy";
import type { Policy } from "@loft/domain/Policy";
import { expect, it } from "vite-plus/test";

import { ruleBehind } from "#/requests/ruleBehind.ts";

const PUBLISH: Thing = { _tag: "Tool", tool: "harbor/publish" };
const DANGEROUS: Thing = { _tag: "Tools", category: "dangerous" };
const policy = (word: Line["word"]): Policy => ({
  id: PolicyId.make("careful"),
  name: "Careful",
  lines: [{ thing: DANGEROUS, word }],
  holds: [{ _tag: "Everywhere" }],
});
const behind = (by: ReadonlyArray<Speaker>, policies: ReadonlyArray<Policy> = [], steps = [[PUBLISH]]) =>
  ruleBehind({ by, lines: [DANGEROUS], steps }, { levels: [], policies });

const BASICS: Speaker = { kind: "basics", name: "Basics" };
const CAREFUL: Speaker = { kind: "policy", name: "Careful" };

it("finds the policy, the level or the tools that ask", () => {
  expect(behind([CAREFUL], [policy("always")], [])).toMatchObject({ _tag: "Policy", policy: { id: "careful" } });
  expect(behind([{ kind: "level", name: "Ask first" }])).toEqual({ _tag: "Level", level: levelNamed([], "ask") });
  expect(behind([{ kind: "set", name: "harbor" }])).toEqual({ _tag: "Tools", set: "harbor" });
});

it("has a default lead to a rule for the thing itself, unless a rule asks beside it", () => {
  for (const by of [BASICS, { kind: "usual", name: "" } as const]) {
    expect(behind([by])).toEqual({ _tag: "None", things: [PUBLISH] });
  }
  expect(behind([BASICS, CAREFUL], [policy("ask")])).toMatchObject({ _tag: "Policy" });
});

it("finds nothing where no rule would change it", () => {
  // It is asked each time, whatever is said.
  expect(behind([BASICS], [], [])).toBeUndefined();
  expect(behind([CAREFUL], [policy("allow")], [])).toBeUndefined();
  expect(behind([{ kind: "level", name: "Full access" }], [], [])).toBeUndefined();
  // Or its policy is gone.
  expect(behind([CAREFUL])).toBeUndefined();
  expect(ruleBehind(undefined, { levels: [], policies: [] })).toBeUndefined();
});
