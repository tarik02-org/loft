import { expect, it } from "vite-plus/test";

import { AccountId } from "../contract/Forge.ts";
import { groupsOf, issueGroup, pullGroup } from "./groups.ts";
import type { Group } from "./groups.ts";

const idle = { isRunning: false, hasOpenPull: false };
const running = { ...idle, isRunning: true };
const ready = { why: "other", state: "open", checked: "passing", merging: "possible" } as const;

it("needs a passing, mergeable non-draft or a request for the person's review", () => {
  expect(pullGroup(ready, idle)).toBe("attention");
  expect(pullGroup({ ...ready, checked: null }, idle)).toBe("rest");
  expect(pullGroup({ ...ready, merging: "blocked" }, idle)).toBe("rest");
  expect(pullGroup({ ...ready, state: "draft" }, idle)).toBe("active");
  expect(pullGroup({ ...ready, checked: "pending" }, idle)).toBe("active");
  expect(pullGroup({ ...ready, checked: "pending", why: "asked" }, running)).toBe("attention");
});

it("leaves others' failures to them unless a thread is working on it", () => {
  for (const problem of [{ checked: "failing" }, { merging: "conflicts" }] as const) {
    const pull = { ...ready, ...problem };
    expect(pullGroup(pull, idle)).toBe("rest");
    expect(pullGroup(pull, running)).toBe("active");
    expect(pullGroup({ ...pull, why: "own" }, running)).toBe("attention");
  }
});

it("puts assignment and triage before work already under way", () => {
  const issue = { why: "own", labels: [] } as const;
  expect(issueGroup(issue, idle)).toBe("rest");
  expect(issueGroup(issue, running)).toBe("active");
  expect(issueGroup({ ...issue, hasOpenPull: true }, idle)).toBe("active");
  expect(issueGroup(issue, { ...idle, hasOpenPull: true })).toBe("active");
  expect(issueGroup({ ...issue, why: "assigned" }, running)).toBe("attention");
  expect(issueGroup({ ...issue, labels: [{ name: "Needs-triage", color: null }] }, idle)).toBe("attention");
});

const row = (number: number, group: Group, position?: number, address = "one") => ({
  ref: { accountId: AccountId.make(String(number)), repository: "acme/app", kind: "pull" as const, number },
  address,
  group,
  stack: position === undefined ? undefined : { id: 8, size: 2, position },
});

it("moves a whole stack to its most pressing group in base-first order, at the first match", () => {
  const top = row(3, "active", 2);
  const base = row(1, "attention", 1);
  const other = row(2, "attention");
  const apart = row(4, "rest", 1, "two");
  expect(groupsOf([top, other, apart, base])).toEqual({ attention: [base, top, other], active: [], rest: [apart] });
  expect(groupsOf([top, other]).active).toEqual([top]);
});
