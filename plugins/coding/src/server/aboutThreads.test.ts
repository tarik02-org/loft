import { expect, it } from "vite-plus/test";

import type { Glance } from "../Link.ts";
import { pullLine } from "./aboutThreads.ts";

const now = 3_600_000;
const glance: Glance = {
  title: "Fix login",
  url: "https://git.example/acme/web/pull/360",
  state: "draft",
  head: "fix-login",
  checked: "passing",
  reviewed: null,
  hasConflicts: false,
};
const line = (more: Partial<Glance> = {}, problem: string | null = null) =>
  pullLine({ glance: { ...glance, ...more }, lookedAt: now - 4 * 60_000, problem }, "acme/web#360", now);

it("says how a pull request stands and when that was seen", () => {
  expect(line()).toBe('Pull request acme/web#360 "Fix login": draft, checks passed (4m ago).');
  expect(line({ state: "open", checked: "failing", hasConflicts: true })).toBe(
    'Pull request acme/web#360 "Fix login": open, checks failed, has conflicts (4m ago).',
  );
  expect(line({ state: "merged", checked: "failing" })).toBe('Pull request acme/web#360 "Fix login": merged (4m ago).');
});

it("does not pass off as new what its host did not say, nor say how one stands that nobody has seen", () => {
  expect(line({}, "Rate limit")).toContain("draft, checks passed (as it was before its host stopped answering)");
  expect(pullLine({ glance: null, lookedAt: null, problem: null }, "acme/web#360", now)).toBe(
    "Pull request acme/web#360.",
  );
});
