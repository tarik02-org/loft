import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { LinkId } from "../Link.ts";
import type { Glance } from "../Link.ts";
import { AccountId } from "../contract/Forge.ts";
import type { StoredLink } from "./LinkStore.ts";
import type { Seen } from "./news.ts";
import { isSeen, newsText, sinceLast } from "./since.ts";
import type { Standings } from "./since.ts";

const [ME, CHILD] = [ThreadId.make("me"), ThreadId.make("child")];

interface Is extends Partial<Pick<Glance, "state" | "checked" | "reviewed" | "hasConflicts">> {
  readonly seen?: Partial<Seen>;
  readonly row?: Partial<StoredLink>;
}
const rowOf = ({ seen, row, ...glance }: Is, number = 1): StoredLink => {
  const now: Glance = {
    title: "Tides",
    url: "u",
    state: "open",
    head: "tides",
    checked: null,
    reviewed: null,
    hasConflicts: false,
    ...glance,
  };
  const { state, checked, hasConflicts } = now;
  return {
    id: LinkId.make(`link-${number}`),
    threadId: CHILD,
    ref: { accountId: AccountId.make("account"), repository: "acme/app", kind: "pull", number },
    by: "agent",
    isWatched: false,
    passive: false,
    glance: now,
    problem: null,
    address: "https://forge.example",
    note: null,
    on: null,
    seen: { state, commit: "one", checked, isPassing: false, hasConflicts, comments: [], ...seen },
    lookedAt: 0,
    mark: null,
    isOwn: true,
    endedAt: null,
    ...row,
  };
};

/** What an agent is told as something goes from one state to the next, a message after each. */
const told = (...states: ReadonlyArray<Is>) => {
  let before: Standings | undefined;
  return states.map((is) => {
    const { known, news } = sinceLast([rowOf(is)].filter(isSeen), { threadId: ME, started: [CHILD], before });
    before = known;
    return newsText(news, () => "")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => line.replace(/^- (.*): $/, "$1"));
  });
};
const PASSED = { checked: "passing" } as const;
const FAILED = { checked: "failing" } as const;
const RUNNING = { checked: "pending" } as const;

it("tells of checks once they have failed or passed for sure, and not that they run", () => {
  const unsure = { ...PASSED, seen: { checked: null } };
  expect(told({}, RUNNING, unsure, PASSED, RUNNING, PASSED)).toEqual([[], [], [], ["Checks passed"], [], []]);
  expect(told(PASSED, FAILED, RUNNING, FAILED, unsure, PASSED)).toEqual([
    [],
    ["Checks failed"],
    [],
    [],
    [],
    ["Checks passed"],
  ]);
});

it("tells of a review, a conflict and the end, and of nothing beside the end", () => {
  const conflicts = { hasConflicts: true };
  expect(
    told({}, { reviewed: "required" }, { reviewed: "approved", ...conflicts }, conflicts, {}, conflicts, {
      state: "merged",
      ...FAILED,
    }),
  ).toEqual([
    [],
    [],
    ["In conflict with the branch it goes into", "Approved"],
    [],
    [],
    ["In conflict with the branch it goes into"],
    ["Merged"],
  ]);
  expect(told({ state: "closed" }, { state: "draft" }, { state: "open" })).toEqual([[], ["Opened again"], []]);
});

const own = { threadId: ME };
const merged = (row: Partial<StoredLink>, seen: Partial<Seen> = {}): Is => ({ state: "merged", row, seen });
/** What it is told as something is like this, and was open before. */
const thenTold = (is: Is) => told(is.row === undefined ? {} : { row: is.row }, is).at(-1);

it("does not tell an agent what it did itself, or gets as an item anyway", () => {
  expect(thenTold(merged({}, { stateBy: { is: "merged", who: ME } }))).toEqual([]);
  expect(thenTold(merged({}, { stateBy: { is: "merged", who: CHILD } }))).toEqual([
    `Merged by the agent of loft:thread/${CHILD}`,
  ]);
  // Who closed it before did not merge it.
  expect(thenTold(merged({}, { stateBy: { is: "closed", who: ME } }))).toEqual(["Merged"]);
  expect(thenTold(merged(own))).toEqual([]);
  expect(thenTold({ ...FAILED, row: own })).toEqual(["Checks failed"]);
  expect(thenTold({ ...FAILED, row: { ...own, isWatched: true } })).toEqual([]);
  // An issue that is closed in Loft comes to no thread as an item.
  const ref = { accountId: AccountId.make("account"), repository: "acme/app", kind: "issue", number: 1 } as const;
  const issue: Is = { state: "closed", row: { ...own, ref } };
  expect(thenTold(issue)).toEqual([]);
  expect(thenTold({ ...issue, seen: { stateBy: { is: "closed", who: "person" } } })).toEqual(["Closed by the person"]);
});

it("names ten in a line, and says how many more there are", () => {
  const before = Object.fromEntries(
    Object.keys(
      sinceLast(Array.from({ length: 24 }, (_, at) => rowOf({}, at + 1)).filter(isSeen), {
        threadId: ME,
        started: [CHILD],
        before: {},
      }).known,
    ).map((key) => [key, { state: "open" as const }]),
  );
  const rows = Array.from({ length: 24 }, (_, at) => rowOf(at < 14 ? { state: "merged" } : FAILED, at + 1));
  const { news } = sinceLast(rows.filter(isSeen), { threadId: ME, started: [CHILD], before });
  const text = newsText(news, ({ number }, isShort) => `${isShort === true ? "" : "acme/app"}#${number}`);
  expect(text.split("\n")).toEqual([
    "- Merged: acme/app#1, #2, #3, #4, #5, #6, #7, #8, #9, #10",
    "- Checks failed: acme/app#15, #16, #17, #18, #19, #20, #21, #22, #23, #24",
    "- And 4 more: `pulls__list` and `issues__list` have those changed last first.",
  ]);
});
