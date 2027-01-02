import { expect, it } from "vite-plus/test";

import { AccountId } from "../contract/Forge.ts";
import type { Check, Pull } from "../contract/Forge.ts";
import { isHeldUp, obstaclesOf, wordsOf } from "./standing.ts";

const check = (name: string, state: Check["state"]): Check => ({
  id: name,
  name,
  state,
  description: null,
  url: null,
  took: null,
  hasLog: false,
});
const pull = (more: Partial<Pull> = {}): Pull => ({
  ref: { accountId: AccountId.make("a"), repository: "acme/app", kind: "pull", number: 1 },
  url: "",
  title: "",
  author: null,
  labels: [],
  createdAt: 0,
  updatedAt: 0,
  state: "open",
  head: "fix",
  base: "main",
  body: "",
  commit: "",
  commits: 1,
  files: 1,
  added: 1,
  removed: 1,
  reviewed: null,
  reviewers: [],
  assignees: [],
  merging: "possible",
  methods: ["squash"],
  checks: [],
  entries: [],
  ...more,
});
const said = (of: Pull) => obstaclesOf(of).map((one) => wordsOf(one, of));

it("says each thing that is in the way, and nothing where there is none", () => {
  expect(said(pull({ checks: [check("test", "success")] }))).toEqual([]);
  const checks = [check("test", "failure"), check("deploy", "waiting"), check("lint", "pending")];
  expect(said(pull({ checks, merging: "conflicts", reviewed: "required" }))).toEqual([
    "test failed",
    "deploy needs someone's action",
    "Conflicts with main",
    "1 of 3 checks is running",
    "Waiting for a review",
  ]);
});

it("names the rule of the repository only where nothing else tells why", () => {
  expect(said(pull({ merging: "blocked" }))).toEqual(["The repository's rules don't allow merging yet"]);
  expect(said(pull({ merging: "blocked", checks: [check("test", "failure")] }))).toEqual(["test failed"]);
});

it("is in the way where the settings and the rules leave no way to merge, also as all else is well", () => {
  const stuck = pull({ methods: [] });
  expect(said(stuck)).toEqual(["The repository's settings and rules leave no way to merge it"]);
  expect(isHeldUp(stuck)).toBe(true);
});

it("leaves a failed check to a person where the host would merge all the same", () => {
  expect(isHeldUp(pull({ checks: [check("test", "failure")] }))).toBe(false);
  expect(isHeldUp(pull({ merging: "conflicts" }))).toBe(true);
  expect(isHeldUp(pull({ state: "draft" }))).toBe(true);
});

it("has nothing to say of one that is over", () => {
  expect(said(pull({ state: "merged", checks: [check("test", "failure")] }))).toEqual([]);
});
