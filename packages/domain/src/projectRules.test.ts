import { expect, it } from "vite-plus/test";

import type { Line } from "./Permission.ts";
import { PolicyId } from "./Policy.ts";
import type { Holding, Policy } from "./Policy.ts";
import { ProjectId } from "./Project.ts";
import { policyOfProject, savingRules } from "./projectRules.ts";

const project = { id: ProjectId.make("bot"), name: "Harbour bot" };
const parent = { id: ProjectId.make("harbour"), name: "Harbour" };
const at = ({ id }: { readonly id: ProjectId }): Holding => ({ _tag: "Project", projectId: id });
const line = (tool: string, word: Line["word"] = "allow"): Line => ({ thing: { _tag: "Tool", tool }, word });
const policy = (name: string, holds: ReadonlyArray<Holding>, ...lines: ReadonlyArray<Line>): Policy => ({
  id: PolicyId.make(name),
  name,
  lines,
  holds,
});

it("takes the policy that holds in the project alone, by its name if there are several", () => {
  const shared = policy("Shared", [at(project), at(parent)]);
  const byHand = policy("By hand", [at(project)]);
  const named = policy("Harbour bot", [at(project)]);
  expect(policyOfProject([shared, policy("Above", [at(parent)])], project)).toBeUndefined();
  expect(policyOfProject([shared, byHand], project)).toBe(byHand);
  expect(policyOfProject([byHand, named], project)).toBe(named);
});

it("makes the policy with the first rule and takes it away with the last", () => {
  const rules = [line("pulls/merge")];
  const wanted = { name: "Harbour bot", lines: rules, holds: [at(project)] };
  expect(savingRules([], project, rules)).toEqual({ policy: undefined, wanted });
  const byHand = policy("By hand", [at(project)], line("pulls/close"));
  expect(savingRules([byHand], project, rules)).toEqual({ policy: byHand, wanted: { ...wanted, name: "By hand" } });
  expect(savingRules([byHand], project, [])).toEqual({ policy: byHand, wanted: undefined });
});

it("finds a name for it that is free and not too long", () => {
  const taken = policy("Harbour bot", [{ _tag: "Everywhere" }]);
  expect(savingRules([taken], project, [line("a/b")]).wanted?.name).toBe("Harbour bot 2");
  const long = { ...project, name: "x".repeat(60) };
  const first = savingRules([], long, [line("a/b")]).wanted?.name ?? "";
  expect(first).toBe("x".repeat(40));
  const second = savingRules([policy(first, [{ _tag: "Everywhere" }])], long, [line("a/b")]).wanted?.name ?? "";
  expect(second.length).toBeLessThanOrEqual(40);
  expect(second).not.toBe(first);
});
