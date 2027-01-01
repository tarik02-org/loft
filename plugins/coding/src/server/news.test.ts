import { expect, it } from "vite-plus/test";

import type { Unplaced, UnplacedIssue } from "../contract/Adapters.ts";
import type { Check, CheckState, Entry, Pull } from "../contract/Forge.ts";
import { look } from "./news.ts";
import type { Seen } from "./news.ts";

const check = (name: string, state: CheckState): Check => ({
  id: name,
  name,
  state,
  description: null,
  url: null,
  took: null,
  hasLog: true,
});
const said = (id: string, body = id): Entry => ({
  _tag: "Said",
  comment: { id, author: { login: "bob", name: null, avatarUrl: null, isBot: false }, body, at: 0, url: null },
});
const pull = (more: Partial<Unplaced<Pull>> = {}): Unplaced<Pull> => ({
  number: 1,
  url: "u",
  title: "Fix",
  author: null,
  labels: [],
  createdAt: 0,
  updatedAt: 0,
  state: "open",
  head: "fix",
  base: "main",
  body: "",
  commit: "one",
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

/** What a thread is told as a pull request goes from one state to the next, one after another. */
const told = (...states: ReadonlyArray<Partial<Unplaced<Pull>>>) => {
  let seen: Seen | undefined;
  return states.map((more) => {
    const { seen: next, news } = look(seen, { kind: "pull", item: pull(more) }, 0);
    seen = next;
    return news;
  });
};
const PENDING = [check("test", "success"), check("build", "pending")];
const PASSED = [check("test", "success"), check("build", "success")];
const FAILED = [check("test", "failure"), check("build", "pending")];

it("has no news at the first look, whatever there is", () => {
  expect(told({ checks: FAILED, entries: [said("1")] })).toEqual([undefined]);
});

it("tells of a check that failed at once, and names it", () => {
  expect(told({ checks: PENDING }, { checks: FAILED }, { checks: FAILED })).toEqual([
    undefined,
    expect.objectContaining({ happened: ["checks failing"], failed: [{ check: "test", name: "test" }] }),
    undefined,
  ]);
});

it.each(["pending", "waiting"] as const)("tells once when the last %s check ends after a failure", (state) => {
  const done = { checks: [check("test", "failure"), check("build", "success")] };
  const waiting = { checks: [check("test", "failure"), check("build", state)] };

  expect(told({ checks: FAILED }, waiting, done, done)).toEqual([
    undefined,
    undefined,
    expect.objectContaining({ happened: ["checks finished with failures"], failed: [{ check: "test", name: "test" }] }),
    undefined,
  ]);
});

it("does not announce skipped jobs as passing before the tests arrive", () => {
  const skipped = { checks: [check("release", "skipped"), check("publish", "skipped")] };
  const passed = { checks: [...skipped.checks, check("test", "success")] };

  expect(told({}, skipped, skipped, passed, passed)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    expect.objectContaining({ happened: ["checks passing"] }),
  ]);
});

it("tells that checks passed only when no other came after them", () => {
  const [, first, second, later] = told(
    { checks: PENDING },
    { checks: PASSED },
    { checks: PASSED },
    { checks: PASSED },
  );
  expect(first).toBeUndefined();
  expect(second).toMatchObject({ happened: ["checks passing"] });
  expect(later).toBeUndefined();
  // A deployment that starts after the tests.
  expect(told({ checks: PENDING }, { checks: PASSED }, { checks: PENDING }, { checks: PASSED })).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});

it("tells again of the same end of checks for another commit, or when they ran again", () => {
  const [, , again] = told({ checks: PENDING }, { checks: FAILED }, { checks: FAILED, commit: "two" });
  expect(again).toMatchObject({ happened: ["checks failing"] });
  const rerun = told({ checks: PENDING }, { checks: FAILED }, { checks: PENDING }, { checks: FAILED });
  expect(rerun.at(-1)).toMatchObject({ happened: ["checks failing"] });
});

it("tells of new comments, but not of those it knew, and cuts long ones", () => {
  const [, news] = told({ entries: [said("1")] }, { entries: [said("1"), said("2", "x".repeat(5000))] });
  expect(news).toMatchObject({ happened: ["a new comment"], comments: [{ by: "bob" }] });
  expect(JSON.stringify(news).length).toBeLessThan(1000);
});

it("tells of conflicts, and of the end", () => {
  expect(told({}, { merging: "conflicts" }, { merging: "conflicts" }, { state: "merged" })).toEqual([
    undefined,
    expect.objectContaining({ happened: ["conflicts with the branch it goes into"] }),
    undefined,
    expect.objectContaining({ happened: ["merged"], state: "merged" }),
  ]);
});

/** One on top of #1, whose branch is `part-1`. */
const onto = (base: string, below: "merged" | "open", more: Partial<Unplaced<Pull>> = {}): Partial<Unplaced<Pull>> => {
  const layer = { title: "Part", checked: null };
  const layers = [
    { ...layer, number: 1, state: below, head: "part-1" },
    { ...layer, number: 2, state: "open", head: "part-2" },
  ] as const;
  return { ...more, number: 2, base, stack: { id: 1, position: 2, size: 2, base: "main", layers } };
};

it("tells nothing of a stack that its host moves once the one below is merged", () => {
  const passed = onto("part-1", "open", { checks: PASSED });
  expect(
    told(
      passed,
      passed,
      // Its branch is not another yet, and holds what is merged already.
      onto("part-1", "merged", { checks: PASSED, merging: "conflicts" }),
      onto("main", "merged", { checks: PENDING, commit: "two", merging: "conflicts" }),
      onto("main", "merged", { checks: PASSED, commit: "two" }),
      onto("main", "merged", { checks: PASSED, commit: "two" }),
    ),
  ).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
});

it("tells of conflicts that stay after that, of checks that fail, and that a later commit passes", () => {
  const passed = onto("part-1", "open", { checks: PASSED });
  const moved = (more: Partial<Unplaced<Pull>>) => onto("main", "merged", { commit: "two", ...more });
  const conflict = told(passed, passed, moved({ merging: "conflicts" }), moved({ merging: "conflicts" }));
  expect(conflict.at(-1)).toMatchObject({ happened: ["conflicts with the branch it goes into"] });
  const failed = told(passed, passed, moved({ checks: FAILED }), moved({ checks: PASSED }), moved({ checks: PASSED }));
  expect(failed.slice(2)).toEqual([
    expect.objectContaining({ happened: ["checks failing"] }),
    undefined,
    expect.objectContaining({ happened: ["checks passing"] }),
  ]);
  const later = moved({ checks: PASSED, commit: "three" });
  expect(told(passed, passed, moved({ checks: PASSED }), moved({ checks: PASSED }), later, later).at(-1)).toMatchObject(
    { happened: ["checks passing"] },
  );
});

const issue = (status: string | undefined, assignees: ReadonlyArray<string>, state: "open" | "closed" = "open") => {
  const item: UnplacedIssue = {
    number: 1,
    url: "u",
    title: "Fix",
    author: null,
    labels: [],
    createdAt: 0,
    updatedAt: 0,
    state,
    ...(status === undefined ? {} : { status: { name: status, stage: state === "closed" ? "done" : "doing" } }),
    body: "",
    assignees: assignees.map((login) => ({ login, name: null, avatarUrl: null, isBot: false })),
    entries: [],
  };
  return { kind: "issue", item } as const;
};
const happened = (...looks: ReadonlyArray<ReturnType<typeof issue>>) => {
  let seen: Seen | undefined;
  return looks.map((looked) => {
    const { seen: next, news } = look(seen, looked, 0);
    seen = next;
    return news;
  });
};

it("does not take checks for passed while their host lists neither those that failed nor the new ones", () => {
  const [others, all] = [[check("build", "success")], PASSED];
  const failed = look(undefined, { kind: "pull", item: pull({ checks: FAILED }) }, 0);
  const asked: Seen = { ...failed.seen, checked: null, isPassing: false, ranAgainAt: 1000 };
  const lookAt = (seen: Seen, checks: ReadonlyArray<Check>, at: number) =>
    look(seen, { kind: "pull", item: pull({ checks }) }, at);
  const first = lookAt(asked, others, 2000);
  const second = lookAt(first.seen, others, 4000);
  const running = lookAt(second.seen, PENDING, 40_000);
  const passed = lookAt(running.seen, all, 80_000);
  const sure = lookAt(passed.seen, all, 120_000);
  expect([first, second, running, passed, sure].map(({ glance, news }) => [glance.checked, news?.happened])).toEqual([
    ["pending", undefined],
    ["pending", undefined],
    ["pending", undefined],
    ["passing", undefined],
    ["passing", ["checks passing"]],
  ]);
});

it("tells of another status and of whose an issue is now", () => {
  expect(
    happened(
      issue("To Do", []),
      issue("Doing", []),
      issue("Doing", ["ann"]),
      issue("Doing", ["ann"]),
      issue("Doing", []),
    ),
  ).toEqual([
    undefined,
    expect.objectContaining({ happened: ["status changed from To Do to Doing"] }),
    expect.objectContaining({ happened: ["assigned to ann"] }),
    undefined,
    expect.objectContaining({ happened: ["assigned to nobody now"] }),
  ]);
  expect(happened(issue("Doing", []), issue("Done", [], "closed")).at(-1)).toMatchObject({
    happened: ["closed", "status changed from Doing to Done"],
  });
});

it("has no news of what an older look did not note", () => {
  const { status: _status, assignees: _assignees, ...older } = look(undefined, issue("To Do", ["ann"]), 0).seen;
  expect(look(older, issue("Doing", ["bob"]), 0).news).toBeUndefined();
});
