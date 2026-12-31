import { expect, it } from "@effect/vitest";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type { SandboxCheckout } from "@loft/plugin/server/Checkouts";

import { AccountId } from "../contract/Forge.ts";
import type { PullOfProject } from "./LinkStore.ts";
import { outcomesOf } from "./outcomes.ts";

const [projectId, other] = [ProjectId.make("project"), ProjectId.make("other")];
const threadId = ThreadId.make("thread");
const pull = (number: number, more: Partial<PullOfProject> = {}): PullOfProject => ({
  projectId,
  threadId,
  address: "https://forge.example",
  ref: { accountId: AccountId.make("ann"), repository: "acme/app", kind: "pull", number },
  state: "merged",
  commit: `head-${number}`,
  isOwn: true,
  endedAt: number,
  ...more,
});
const OPEN = { state: "open", endedAt: null } as const;
const checkout = (left: SandboxCheckout["left"]): SandboxCheckout => ({
  projectId,
  path: "/work/app",
  environment: "box",
  left,
});
const CLEAN = { hasChanges: false, commits: [] };
const of = (pulls: ReadonlyArray<PullOfProject>, checkouts: ReadonlyArray<SandboxCheckout> = []) =>
  ofAll(pulls, checkouts).filter((one) => one.threadId === undefined);
const ofAll = (pulls: ReadonlyArray<PullOfProject>, checkouts: ReadonlyArray<SandboxCheckout> = []) =>
  outcomesOf({ pulls, checkouts, nameOf: ({ number }) => `#${number}` });
const done = (at: number, because: string) => [{ _tag: "Done", projectId, at, because }];
const notYet = (because: string) => [{ _tag: "NotYet", projectId, because }];

it("says that a project is done once the last of its pull requests is over", () => {
  expect(of([pull(1)])).toEqual(done(1, "#1 merged"));
  expect(of([pull(1), pull(2, OPEN), pull(3)])).toEqual(notYet("#2 is open"));
  expect(of([pull(1, { state: null, endedAt: null })])).toEqual(notYet("#1 is open"));
  expect(of([pull(3), pull(1), pull(2, { state: "closed" })])).toEqual(done(3, "#3 and 1 more merged, #2 closed"));
});

it("counts one once, however many threads and accounts have it", () => {
  const twice = [pull(1, { endedAt: null }), pull(1, { ref: { ...pull(1).ref, accountId: AccountId.make("bob") } })];
  expect(of(twice)).toEqual(done(1, "#1 merged"));
});

it("says nothing by those that a project only waits for, nor by those that were over when they were linked", () => {
  expect(of([pull(1, { isOwn: false })])).toEqual([]);
  expect(of([pull(1, { isOwn: false, ...OPEN }), pull(2)])).toEqual(done(2, "#2 merged"));
  expect(of([pull(1, { endedAt: null })])).toEqual([]);
  expect(of([pull(1, { projectId: other, ...OPEN }), pull(2)])).toEqual([
    { _tag: "NotYet", projectId: other, because: "#1 is open" },
    ...done(2, "#2 merged"),
  ]);
});

it("says beside what was done that a sandbox may have what is nowhere else", () => {
  const pulls = [pull(1)];
  const held = (because: string) => [...done(1, "#1 merged"), ...notYet(because)];
  const changed = checkout({ ...CLEAN, hasChanges: true });
  expect(of(pulls, [checkout(CLEAN)])).toEqual(done(1, "#1 merged"));
  const unchecked = { _tag: "NotYet", projectId, because: "sandbox not checked yet", uncheckedSandbox: "box" };
  expect(of(pulls, [checkout(CLEAN), checkout(undefined)])).toEqual([...done(1, "#1 merged"), unchecked]);
  expect(of(pulls, [changed])).toEqual(held("changes not committed"));
  expect(of(pulls, [checkout({ ...CLEAN, commits: ["head-1", "more"] })])).toEqual(held("commits not pushed"));
  // The person can do something about the one, and nothing about the other.
  expect(of(pulls, [checkout(undefined), changed])).toEqual([...held("changes not committed"), unchecked]);
  expect(of([], [changed])).toEqual(notYet("changes not committed"));
});

it("says which other projects work in the same sandbox", () => {
  const changed = { ...CLEAN, hasChanges: true };
  const beside = { ...checkout(CLEAN), projectId: other };
  expect(of([], [checkout(changed), beside, { ...beside, path: "/work/docs" }])).toEqual([
    { _tag: "NotYet", projectId, because: "changes not committed", usedBy: [other] },
  ]);
  expect(of([], [checkout(changed), { ...beside, environment: "another" }])).toEqual(notYet("changes not committed"));
  // One that it has alone is in the way in any case.
  expect(of([], [checkout(changed), beside, { ...checkout(changed), environment: "own" }])).toEqual([
    { _tag: "NotYet", projectId, because: "changes not committed", usedBy: [other] },
    ...notYet("changes not committed"),
  ]);
});

it("takes commits for safe that were in a merged pull request, though its branch is gone, and not those of a closed one", () => {
  const left = [checkout({ ...CLEAN, commits: ["head-1"] })];
  expect(of([pull(1)], left)).toEqual(done(1, "#1 merged"));
  expect(of([pull(1, { state: "closed" })], left)).toEqual([...done(1, "#1 closed"), ...notYet("commits not pushed")]);
});

const ofThreads = (...pulls: ReadonlyArray<PullOfProject>) =>
  ofAll(pulls, [checkout({ ...CLEAN, hasChanges: true })]).filter((one) => one.threadId !== undefined);
it("says the same of each thread by its own pull requests, and nothing of what is left in sandboxes", () => {
  const beside = ThreadId.make("beside");
  expect(ofThreads(pull(1), pull(2, { threadId: beside, ...OPEN }), pull(3))).toEqual([
    { _tag: "Done", projectId, threadId, at: 3, because: "#3 and 1 more merged" },
    { _tag: "NotYet", projectId, threadId: beside, because: "#2 is open" },
  ]);
  expect(ofThreads(pull(1), pull(1, { threadId: beside, isOwn: false }))).toEqual([
    { _tag: "Done", projectId, threadId, at: 1, because: "#1 merged" },
  ]);
});
