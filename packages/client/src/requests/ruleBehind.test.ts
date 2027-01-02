import { levelNamed } from "@loft/domain/Level";
import type { LevelId } from "@loft/domain/LevelId";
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
const behind = (
  by: ReadonlyArray<Speaker>,
  policies: ReadonlyArray<Policy> = [],
  steps = [[PUBLISH]],
  level: LevelId = "work",
) =>
  ruleBehind(
    { by, lines: [DANGEROUS], steps, ...(steps.length === 0 ? {} : { chains: [[PUBLISH, DANGEROUS]] }) },
    { levels: [], policies, level: levelNamed([], level) },
  );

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
  // Though its rule asks too.
  expect(behind([CAREFUL], [policy("ask")], [])).toBeUndefined();
  expect(behind([{ kind: "level", name: "Ask first" }], [], [])).toBeUndefined();
  // The level says something of all such tools, and is nearer than a rule of the project.
  expect(behind([{ kind: "usual", name: "" }], [], [[PUBLISH]], "full")).toBeUndefined();
  // Or its policy is gone.
  expect(behind([CAREFUL])).toBeUndefined();
  expect(ruleBehind(undefined, { levels: [], policies: [], level: levelNamed([], "work") })).toBeUndefined();
});

it("leads to a new rule on Full access too, where only the level of another thread asks", () => {
  const asked = { by: [BASICS], lines: [DANGEROUS], steps: [[PUBLISH]], chains: [[PUBLISH, DANGEROUS]] as const };
  const because = [{ threadId: null, level: "Standard" }];
  const rules = { levels: [], policies: [], level: levelNamed([], "full") };
  expect(ruleBehind({ ...asked, because }, rules)).toEqual({ _tag: "None", things: [PUBLISH] });
});
