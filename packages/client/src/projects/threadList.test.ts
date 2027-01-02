import { CallId } from "@loft/domain/CallId";
import { EnvironmentId } from "@loft/domain/Environment";
import { SubscriptionId } from "@loft/domain/Subscription";
import type { Subscription } from "@loft/domain/Subscription";
import { ThreadId } from "@loft/domain/Thread";
import type { PendingFailover, Thread } from "@loft/domain/Thread";
import { ModelId } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import type { Outcome } from "@loft/domain/ProjectOutcome";
import { PluginId } from "@loft/domain/Plugin";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

import { fitsTogether } from "#/equipment/equipment.ts";
import {
  activeAncestorsIn,
  begunBy,
  beside,
  branchOf,
  countIn,
  firstOf,
  helpersOf,
  inOrder,
  leadOf,
  markOfThread,
  sectionsOf,
  plannedIn,
  putAwayBy,
  standingOf,
  threadList,
  treesOf,
} from "#/projects/threadList.ts";
import type { Branch, Helpers, Places } from "#/projects/threadList.ts";
import { endingWords } from "#/projects/markWords.ts";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { onlyIn } from "@loft/domain/Zones";
import { waitsOf } from "#/testing/lists.ts";

const site = ProjectId.make("site");
const project = (id: string, touchedAt: number, more: Partial<Project> = {}) => projectOf(id, { touchedAt, ...more });
const thread = (id: string, projectId: string, updatedAt: number, parent?: string) =>
  threadOf(id, {
    projectId: ProjectId.make(projectId),
    parent: parent === undefined ? null : { threadId: ThreadId.make(parent), callId: CallId.make("c") },
    updatedAt,
  });
const known = {
  projects: [project("new", 5), project("old", 7, { parentId: site }), project("site", 9, { name: "Web shop" })],
  threads: [thread("a", "old", 1), thread("b", "new", 50), thread("beside", "old", 2), thread("helper", "old", 9, "a")],
  older: [],
  requests: [],
  subscriptions: [],
  waits: [],
  outcomes: [],
};
const titles = (query: string) => threadList(known, query).map((entry) => firstOf(entry)?.title);

it("lists projects by when a person last wrote there, whatever their agents did since", () => {
  expect(titles("")).toEqual(["Title a", "Title b"]);
  const [entry] = threadList(known, "");
  expect(entry?.threads.map(({ id }) => id)).toEqual(["a", "beside"]);
  expect(entry?.subagents.map(({ id }) => id)).toEqual(["helper"]);
  expect(entry?.within).toEqual(["Web shop"]);
});

it("knows which thread a call has begun, also of a call that a fork shows", () => {
  const callId = CallId.make("call");
  const [from, other] = [ThreadId.make("a"), ThreadId.make("b")];
  const begun = { ...thread("begun", "new", 3), startedBy: { threadId: from, callId, isAwaited: true } };
  const fork = { ...thread("fork", "old", 4), forkedFrom: { threadId: from, position: 9 } };
  const all = [...known.threads, begun, fork];
  expect(begunBy(all, { threadId: from, callId })).toBe(begun);
  expect(begunBy(all, { threadId: fork.id, callId })).toBe(begun);
  // Calls go by their IDs only within a thread.
  expect(begunBy(all, { threadId: other, callId })).toBeUndefined();
  expect(begunBy(all, { threadId: from, callId: CallId.make("another") })).toBeUndefined();
});

it("finds by the project, by what that is inside of and by every thread, whatever the order of words", () => {
  expect(titles("shop WEB")).toEqual(["Title a"]);
  expect(titles("beside")).toEqual(["Title a"]);
  expect(titles("title b")).toEqual(["Title a", "Title b"]);
  expect(titles("nothing")).toEqual([]);
});

it("lets together only what one zone has", () => {
  const [work, home] = [ZoneId.make("work"), ZoneId.make("home")];
  const [shared, laptop] = [EnvironmentId.make("shared"), EnvironmentId.make("laptop")];
  const all = {
    projects: [{ id: site, zoneId: work }],
    environments: [
      { id: shared, zones: onlyIn(work, home) },
      { id: laptop, zones: onlyIn(home) },
    ],
  };
  const fits = (parentId: ProjectId | null, environmentIds: ReadonlyArray<EnvironmentId>, zone: ZoneId) =>
    fitsTogether(all, { parentId, environmentIds }, zone);
  expect(fits(site, [shared], work)).toBe(true);
  expect(fits(site, [shared], home)).toBe(false);
  expect(fits(site, [shared, laptop], work)).toBe(false);
  expect(fits(null, [shared, laptop], home)).toBe(true);
  expect(fits(null, [laptop], work)).toBe(false);
  expect(fits(null, [], work)).toBe(true);
});

const DAY = 86_400_000;
const now = 100 * DAY;
const zone = ZoneId.make("zone");

type Row = readonly [string, Partial<Project>, (Partial<Thread> | undefined)?];
interface Options {
  readonly settleAfterDays?: number;
  readonly asking?: ReadonlyArray<string>;
  /** Those that ask what their agents go on without. */
  readonly aside?: ReadonlyArray<string>;
  readonly listening?: ReadonlyArray<string>;
  /** Those in which somebody has begun a thread, and not sent it. */
  readonly begun?: ReadonlyArray<string>;
  /** Those that something wakes again and again. */
  readonly repeating?: ReadonlyArray<string>;
  readonly outcomes?: ReadonlyArray<Outcome>;
  readonly settleWhenDone?: boolean;
  readonly settleDoneAfterHours?: 0 | 1 | 24;
  readonly places?: Places;
}
const questionOf = (id: string, isAwaited: boolean) => ({
  threadId: ThreadId.make(id),
  ask: { _tag: "Questions" as const, questions: [], isAwaited },
});
const EVENT: WaitsFor = {
  _tag: "Event",
  name: "tracker/issue.opened",
  since: 0,
  subscriptionId: SubscriptionId.make("one"),
};
const NIGHTLY: WaitsFor = {
  _tag: "OfPlugin",
  plugin: PluginId.make("automation"),
  id: "nightly",
  name: "Look at the tests",
  kind: "repeats",
  since: 0,
};
/** Each with one thread that is called as it, unless that is `undefined`. */
const sectionsWith = (
  all: ReadonlyArray<Row>,
  {
    settleAfterDays,
    settleWhenDone,
    settleDoneAfterHours,
    places,
    asking = [],
    aside = [],
    listening = [],
    begun = [],
    repeating = [],
    outcomes = [],
  }: Options = {},
) => {
  const threads = all.flatMap((row) => {
    const [id, more, state] = row;
    return row.length === 3 && state === undefined ? [] : [{ ...thread(id, id, more.touchedAt ?? now), ...state }];
  });
  return sectionsOf(
    {
      zones: [{ id: zone, name: "zone", isUsual: true, settings: {} }],
      settings: {
        ...(settleAfterDays === undefined ? {} : { settleAfterDays }),
        ...(settleWhenDone === undefined ? {} : { settleWhenDone }),
        ...(settleDoneAfterHours === undefined ? {} : { settleDoneAfterHours }),
      },
      projects: all.map(([id, more]) => project(id, now, more)),
      threads,
      older: [],
      requests: [...asking.map((id) => questionOf(id, true)), ...aside.map((id) => questionOf(id, false))],
      subscriptions: listening.map((id) => ({
        threadId: ThreadId.make(id),
        state: { _tag: "Active" as const },
        problem: null,
      })),
      waits: waitsOf(
        threads,
        Object.fromEntries([...listening.map((id) => [id, [EVENT]]), ...repeating.map((id) => [id, [NIGHTLY]])]),
      ),
      outcomes,
      begun: new Set(begun),
      places,
    },
    now,
  );
};
type Shown = string | readonly [string, ReadonlyArray<Shown>] | readonly [string, ReadonlyArray<Shown>, string];
/** Names, with those inside behind them, and how many of these are done. */
const shown = (all: ReadonlyArray<Branch>): ReadonlyArray<Shown> =>
  all.map(({ project: { id }, children, done }) =>
    done.length > 0
      ? [id, shown(children), `${done.length} done`]
      : children.length > 0
        ? [id, shown(children)]
        : (id as string),
  );
const sections = (all: ReadonlyArray<Row>, options?: Options) => {
  const { pinned, active, snoozed, settled } = sectionsWith(all, options);
  return { pinned: shown(pinned), active: shown(active), snoozed: shown(snoozed), settled: shown(settled) };
};
const within = (id: string, more: Partial<Project> = {}) => ({ ...more, parentId: ProjectId.make(id) });
const old = { touchedAt: now - 8 * DAY };
const EMPTY: Row[2] = undefined;

const HOUR = 3_600_000;
const quiet = { touchedAt: now - 3 * HOUR };
const doneAt = (id: string, at: number): Outcome => ({
  _tag: "Done",
  projectId: ProjectId.make(id),
  at,
  because: `${id} merged`,
});

it("settles one whose work is done, and says because of what", () => {
  const { active, settled } = sectionsWith(
    [
      ["done", quiet],
      ["just now", quiet],
      ["by hand", { ...quiet, settled: true }],
      ["old", old],
      ["unknown", quiet],
    ],
    { outcomes: [doneAt("done", now - 2 * HOUR), doneAt("just now", now - 1000), doneAt("by hand", now - 2 * HOUR)] },
  );
  expect(shown(active)).toEqual(["unknown", "just now"]);
  expect(settled.map(({ project: { id }, settledBecause }) => [id, settledBecause])).toEqual([
    ["done", "done merged"],
    ["by hand", undefined],
    ["old", undefined],
  ]);
});

const planned = (id: string): Outcome => ({
  _tag: "NotYet",
  projectId: ProjectId.make(id),
  because: "Nightly is planned",
  isPlanned: true,
});

/** What the rows say of what becomes of them. */
const endings = (all: ReadonlyArray<Row>, options?: Options) =>
  sectionsWith(all, options).active.map(({ project: { id }, ending, isLow }) => [
    id,
    ending === undefined ? undefined : endingWords(ending, now),
    isLow,
  ]);

it("has one below the others from when its work is done, and says when it settles", () => {
  const all: ReadonlyArray<Row> = [
    ["leaving", { touchedAt: now - 20 * 60_000 }],
    ["open", { touchedAt: now - 2 * HOUR }],
  ];
  const outcomes = [doneAt("leaving", now - 1000)];
  expect(endings(all, { outcomes })).toEqual([
    ["open", undefined, false],
    ["leaving", "leaving merged · settles in 1h", true],
  ]);
  expect(endings(all, { outcomes, settleDoneAfterHours: 24 }).at(-1)).toEqual([
    "leaving",
    "leaving merged · settles in 24h",
    true,
  ]);
  expect(sections(all, { outcomes, settleDoneAfterHours: 0 })).toMatchObject({
    active: ["open"],
    settled: ["leaving"],
  });
});

it.each<[string, Row[2], Options]>([
  ["needs your answer", {}, { asking: ["it"] }],
  ["last turn failed", { state: "failed" }, {}],
  ["not read yet", { unread: true }, {}],
  ["still working", { state: "running" }, {}],
  ["still waiting", {}, { listening: ["it"] }],
  ["has a question", {}, { aside: ["it"] }],
  ["something is planned", {}, { repeating: ["it"] }],
  [
    "commits not pushed",
    {},
    {
      outcomes: [doneAt("it", now), { _tag: "NotYet", projectId: ProjectId.make("it"), because: "commits not pushed" }],
    },
  ],
])("says of one that is done why it stays, in its place: %s", (why, state, options) => {
  const all: ReadonlyArray<Row> = [
    ["it", quiet, state],
    ["open", { touchedAt: now - 4 * HOUR }],
  ];
  expect(endings(all, { outcomes: [doneAt("it", now - 2 * HOUR)], ...options })).toEqual([
    ["it", `it merged · ${why}`, false],
    ["open", undefined, false],
  ]);
});

it("lets one go though its sandbox has something, while another one is open that works there, and only then", () => {
  const [own, other] = [ProjectId.make("own"), ProjectId.make("other")];
  const outcomes: ReadonlyArray<Outcome> = [
    doneAt("own", now - 2 * HOUR),
    doneAt("other", now - 2 * HOUR),
    { _tag: "NotYet", projectId: own, because: "commits not pushed", usedBy: [other] },
  ];
  const both: ReadonlyArray<Row> = [
    ["own", quiet],
    ["other", quiet],
  ];
  const running: Row = ["other", quiet, { state: "running" }];
  expect(sections([["own", quiet], running], { outcomes })).toMatchObject({ active: ["other"], settled: ["own"] });
  expect(sections(both, { outcomes })).toMatchObject({ active: ["own"], settled: ["other"] });
  // A pinned one stands by itself, and does not keep open what it is inside of.
  const pinned: Row = ["pinned", { ...quiet, parentId: other, pin: 1 }];
  expect(sections([...both, pinned], { outcomes })).toMatchObject({ active: ["own"], settled: ["other"] });
  // Nor does it matter that what they are both inside of is pinned.
  const whole = ProjectId.make("whole");
  const inside = both.map(([id, more]): Row => [id, { ...more, parentId: whole }]);
  const [top] = sectionsWith([["whole", { ...quiet, pin: 1 }], ...inside], { outcomes }).pinned;
  expect(top?.children.map(({ project: { id } }) => id)).toEqual(["own"]);
});

it("says nothing of one that is pinned, kept or has work that goes on", () => {
  const outcomes = [doneAt("pinned", now), doneAt("kept", now), doneAt("by hand", now)];
  const all: ReadonlyArray<Row> = [
    ["pinned", { ...quiet, pin: 1 }],
    ["kept", { ...quiet, settled: false }],
    ["by hand", { ...quiet, settlesOnlyByHand: true }],
    ["open", quiet],
  ];
  const { pinned, active } = sectionsWith(all, { outcomes });
  expect([...pinned, ...active].map(({ ending }) => ending)).toEqual([undefined, undefined, undefined, undefined]);
});

it("has one inside of another go down there, and what it is in only with all of that", () => {
  const all: ReadonlyArray<Row> = [
    ["whole", quiet],
    ["part", within("whole", quiet)],
    ["other", within("whole", quiet)],
  ];
  const of = (...ids: ReadonlyArray<string>) =>
    sectionsWith(all, { outcomes: ids.map((id) => doneAt(id, now)) }).active;
  expect(shown(of("part"))).toEqual([["whole", ["other", "part"]]]);
  expect(of("whole", "part")[0]?.ending).toMatchObject({ _tag: "Held", why: "has open projects inside" });
  expect(of("whole", "part", "other")[0]?.ending).toEqual({ _tag: "Leaving", because: "whole merged", at: now + HOUR });
});

it("leaves one where it is drawn until it may go, unless a person has settled it", () => {
  const outcomes = [doneAt("it", now - 2 * HOUR)];
  const id = ProjectId.make("it");
  const [stays] = sectionsWith([["it", quiet]], { outcomes, places: {} }).active;
  expect(stays).toMatchObject({ isLow: false, isTold: false, ending: { _tag: "Leaving" } });
  const [low] = sectionsWith([["it", quiet]], { outcomes, places: { [id]: "low" } }).active;
  expect(low).toMatchObject({ isLow: true, isTold: true });
  expect(sections([["it", quiet]], { outcomes, places: { [id]: "away" } }).settled).toEqual(["it"]);
  expect(sections([["it", old]], { places: {} }).active).toEqual(["it"]);
  expect(sections([["it", { ...quiet, settled: true }]], { places: {} }).settled).toEqual(["it"]);
  // What it was drawn as says nothing once somebody has written there.
  expect(sections([["it", {}]], { places: { [id]: "away" } }).active).toEqual(["it"]);
});

it.each<[string, Row[2], Options, Partial<Project>?]>([
  ["is not read", { unread: true }, {}],
  ["works", { state: "running" }, {}],
  ["has failed, though that was seen", { state: "failed" }, {}],
  ["needs an answer", {}, { asking: ["it"] }],
  ["asks what its agent goes on without", {}, { aside: ["it"] }],
  ["listens", {}, { listening: ["it"] }],
  ["is woken again and again", {}, { repeating: ["it"] }],
  ["is pinned", {}, {}, { pin: 1 }],
  ["is snoozed", {}, {}, { snoozedUntil: now + HOUR }],
  ["was snoozed, and nobody has looked since", {}, {}, { snoozedUntil: now - HOUR }],
])("keeps one that is done while it %s, and settles it once that is over", (_why, state, options, more = {}) => {
  const outcomes = [doneAt("it", now - 2 * HOUR)];
  const held = sections([["it", { ...quiet, ...more }, state]], { ...options, outcomes });
  expect(held.settled).toEqual([]);
  expect(sections([["it", quiet]], { outcomes }).settled).toEqual(["it"]);
});

it("is not held by what a settled thread hears of, or is woken by again and again", () => {
  const closed: Row[2] = { closedAt: now - 2 * HOUR };
  const outcomes = [doneAt("it", now - 2 * HOUR)];
  for (const options of [{ listening: ["it"] }, { repeating: ["it"] }]) {
    expect(sections([["it", quiet, closed]], { ...options, outcomes }).settled).toEqual(["it"]);
    expect(sections([["it", old, closed]], options).settled).toEqual(["it"]);
  }
});

it("does not settle one for its age where something is planned, which would rest then without a word", () => {
  expect(sections([["it", old]], { repeating: ["it"] }).active).toEqual(["it"]);
  expect(sections([["it", old]], { outcomes: [planned("it")] }).active).toEqual(["it"]);
  expect(sections([["it", { ...old, settled: true }]], { outcomes: [planned("it")] }).settled).toEqual(["it"]);
});

it("says of nothing in a settled project that it is waited for, but for what its own agents have begun", () => {
  const { settled } = sectionsWith([["it", { ...quiet, settled: true }]], { listening: ["it"] });
  expect(settled.map(({ listening, awaited, own }) => ({ listening, awaited, own }))).toEqual([
    { listening: {}, awaited: {}, own: undefined },
  ]);
});

it("knows by whom a thread is put away, unless its agent works", () => {
  const by = (state: Partial<Thread>, more: Partial<Project> = {}) =>
    putAwayBy(
      {
        ...known,
        zones: [],
        settings: {},
        projects: [project("it", now, more)],
        threads: [{ ...thread("it", "it", now), ...state }],
      },
      ThreadId.make("it"),
      now,
    );
  expect(by({})).toBeUndefined();
  expect(by({ closedAt: 1 }, { settled: true })).toBe("thread");
  expect(by({}, { settled: true })).toBe("project");
  expect(by({ state: "running" }, { settled: true })).toBeUndefined();
  expect(by({}, { settled: true, snoozedUntil: now + HOUR })).toBeUndefined();
});

it("counts what rests in one that is settled although another one beside it still works", () => {
  const all: ReadonlyArray<Row> = [
    ["whole", quiet],
    ["part", within("whole", quiet)],
    ["works", within("whole", quiet), { state: "running" }],
  ];
  const outcomes = [planned("whole"), planned("part"), planned("works")];
  expect(plannedIn(sectionsWith(all, { outcomes }).active)).toBe(1);
});

it("counts what is planned in projects that settle with all inside of them, and nothing where an agent still works", () => {
  const outcomes = [planned("whole"), planned("part"), planned("part"), doneAt("whole", now)];
  const count = (state: Partial<Thread> = {}) =>
    plannedIn(
      sectionsWith(
        [
          ["whole", quiet],
          ["part", within("whole", quiet), state],
        ],
        { outcomes },
      ).active,
    );
  expect(count()).toBe(3);
  // It stays open, and what it is in with it.
  expect(count({ state: "running" })).toBe(0);
  expect(count({ state: "running", unread: true })).toBe(0);
});

it("settles what is inside of others by its own work, and what it is in only after that", () => {
  const all: ReadonlyArray<Row> = [
    ["whole", quiet],
    ["part", within("whole", quiet)],
    ["other", within("whole", quiet)],
  ];
  const [whole, part, other] = ["whole", "part", "other"].map((id) => doneAt(id, now - 2 * HOUR));
  const settling = (...outcomes: ReadonlyArray<Outcome | undefined>) =>
    sections(all, { outcomes: outcomes.flatMap((one) => one ?? []) });
  expect(settling(part, other)).toMatchObject({ active: [["whole", [], "2 done"]], settled: [] });
  expect(settling(whole, part)).toMatchObject({ active: [["whole", ["other"], "1 done"]], settled: [] });
  expect(settling(whole, part, other)).toMatchObject({ active: [], settled: [["whole", [], "2 done"]] });
});

it("goes by days alone where a place says so, for all inside of it", () => {
  const outcomes = [doneAt("it", now - 2 * HOUR), doneAt("inside", now - 2 * HOUR)];
  const inside = ["inside", within("it", quiet)] as const;
  expect(sections([["it", quiet]], { outcomes, settleWhenDone: false }).settled).toEqual([]);
  expect(sections([["it", old]], { outcomes, settleWhenDone: false }).settled).toEqual(["it"]);
  const off = { settings: { settleWhenDone: false } };
  expect(sections([["it", { ...quiet, ...off }], inside], { outcomes }).active).toEqual([["it", ["inside"]]]);
  const on = { settings: { settleWhenDone: true } };
  expect(sections([["it", { ...quiet, ...on }]], { outcomes, settleWhenDone: false }).settled).toEqual(["it"]);
});

it("settles what a person is done with, and what was quiet for long", () => {
  expect(
    sections([
      ["fresh", {}],
      ["quiet", old],
      ["done", { settled: true }],
      ["kept", { ...old, settled: false }],
      ["pinned", { ...old, pin: 1 }],
      ["working", old, { state: "running" }],
      ["unseen", old, { unread: true }],
      ["resumes", old, { state: "failed", resumesAt: now + DAY }],
    ]),
  ).toEqual({
    pinned: ["pinned"],
    active: ["fresh", "kept", "working", "unseen", "resumes"],
    snoozed: [],
    settled: ["done", "quiet"],
  });
});

it("keeps one in the list that nothing was ever in, and lets one go that has only settled ones", () => {
  const made = { ...old, createdAt: old.touchedAt };
  expect(
    sections([
      ["empty", made, EMPTY],
      ["whole", made, EMPTY],
      ["over", within("whole", { settled: true })],
      ["around", made, EMPTY],
      ["pinned", within("around", { pin: 1 })],
      ["left", { ...old, createdAt: 0 }, EMPTY],
    ]),
  ).toEqual({
    pinned: ["pinned"],
    active: ["empty"],
    snoozed: [],
    settled: [["whole", [], "1 done"], "around", "left"],
  });
});

it("goes by the settings of what a project is inside of for how long that is", () => {
  const twoDays = { touchedAt: now - 2 * DAY };
  const api = ["api", { settings: { settleAfterDays: 1 } }] as const;
  expect(sections([["plain", twoDays], api, ["inside", within("api", twoDays)]]).active).toEqual([
    ["api", [], "1 done"],
    "plain",
  ]);
  expect(sections([["plain", old]], { settleAfterDays: 0 }).settled).toEqual([]);
});

it("has projects under what they are inside of, with those that are done apart, and pinned ones in their order", () => {
  expect(
    sections([
      ["shop", {}, EMPTY],
      ["a", within("shop")],
      ["b", {}],
      ["deep", within("a")],
      ["over", within("shop", { settled: true })],
      ["over too", within("shop", old)],
      ["second", within("shop", { pin: 2 })],
      ["first", { pin: 1 }],
    ]),
  ).toEqual({
    pinned: ["first", "second"],
    active: [["shop", [["a", ["deep"]]], "2 done"], "b"],
    snoozed: [],
    settled: [],
  });
});

it("keeps a project that is done in sight while something inside goes on, and lets it go with the last", () => {
  const shop = ["shop", { ...old, settled: true }, EMPTY] as const;
  expect(sections([shop, ["a", within("shop")]])).toMatchObject({ active: [["shop", ["a"]]], settled: [] });
  expect(sections([shop, ["a", within("shop", old)]])).toMatchObject({
    active: [],
    settled: [["shop", [], "1 done"]],
  });
});

it("keeps one that settles only by hand in its place, with what it is in, and says nothing of what is inside of it", () => {
  const outcomes = ["before", "kept", "part"].map((id) => doneAt(id, now - 2 * HOUR));
  const kept = { settlesOnlyByHand: true };
  expect(
    sections(
      [
        ["first", {}],
        ["before", quiet],
        ["kept", { ...quiet, ...kept }],
        ["part", within("kept", quiet)],
        ["quiet", old],
        ["whole", old],
        ["old", within("whole", { ...old, ...kept })],
      ],
      { outcomes },
    ),
  ).toEqual({
    pinned: [],
    active: ["first", ["kept", [], "1 done"], ["whole", ["old"]]],
    snoozed: [],
    settled: ["before", "quiet"],
  });
  const byHand = { ...old, ...kept, settled: true };
  expect(
    sections([
      ["whole", byHand],
      ["old", within("whole", byHand)],
    ]),
  ).toMatchObject({ active: [], settled: [["whole", [], "1 done"]] });
});

const marks = (states: ReadonlyArray<Partial<Thread>>, asking: ReadonlyArray<string> = []) => {
  const rows = states.map((state, index): Row => [`${index}`, within(index === 0 ? "top" : `${index - 1}`), state]);
  const [top] = sectionsWith([["top", {}], ...rows], { asking }).active;
  return [top?.own, top?.mark];
};

it("shows of a folded one what is most pressing in all that is inside", () => {
  expect(marks([{}, {}])).toEqual([undefined, undefined]);
  expect(marks([{ state: "running" }, { unread: true }])).toEqual([undefined, "unread"]);
  expect(marks([{ unread: true }, { state: "failed", unread: true }])).toEqual([undefined, "failed"]);
  expect(marks([{ state: "running" }, {}, { unread: true }], ["1"])).toEqual([undefined, "needsYou"]);
});

const LEFT = { leftCalls: [{ callId: CallId.make("c"), tool: "bash" }] };

it("says that a thread waits for what its agent has begun only where nothing else is to be said", () => {
  expect(marks([LEFT])).toEqual([undefined, "awaits"]);
  expect(marks([{ ...LEFT, state: "running" }])).toEqual([undefined, "running"]);
  // Its answer is no news before it is done, but a failure is, unless it goes on after that by itself.
  expect(marks([{ ...LEFT, unread: true }])).toEqual([undefined, "awaits"]);
  expect(marks([{ ...LEFT, unread: true, state: "failed" }])).toEqual([undefined, "failed"]);
  expect(marks([{ unread: true, state: "failed", resumesAt: now + DAY }])).toEqual([undefined, "awaits"]);
  expect(marks([LEFT, { state: "running" }])).toEqual([undefined, "running"]);
  expect(marks([LEFT], ["0"])).toEqual([undefined, "needsYou"]);
  const threads = [{ ...thread("a", "old", 1), ...LEFT, unread: true }];
  const [entry] = threadList({ ...known, threads, waits: waitsOf(threads) }, "");
  const one = entry?.threads[0];
  expect(
    entry !== undefined && one !== undefined && [markOfThread(entry, one), markOfThread(entry, one, true)],
  ).toEqual(["awaits", "awaits"]);
});

const pausedIn = (phase: PendingFailover["phase"]): Partial<Thread> => ({
  state: "running",
  pendingFailover: {
    id: "one",
    model: ModelId.make("north/opus"),
    target: ModelId.make("north/opus"),
    profileId: null,
    name: "opus",
    reason: "rate_limit",
    until: now + DAY,
    deadline: 0,
    phase,
    trace: [],
    blocked: false,
  },
});

it("says of an agent whose model is paused that it waits, and not that it works", () => {
  expect(marks([pausedIn("waiting")])).toEqual([undefined, "awaits"]);
  expect(marks([pausedIn("countdown")])).toEqual([undefined, "running"]);
});

it("tells of news in a thread that only listens to something, and that it does", () => {
  const listens = ["top", {}, { unread: true }] as const;
  expect(sectionsWith([listens], { listening: ["top"] }).active[0]).toMatchObject({
    mark: "unread",
    listening: { top: "hears" },
  });
});

it("goes on saying that a thread has failed after somebody has seen it, below all else, and without holding anything up", () => {
  const seen = { state: "failed" } as const;
  expect(marks([seen])).toEqual([undefined, "hasFailed"]);
  expect(marks([seen, { state: "running" }])).toEqual([undefined, "running"]);
  expect(marks([seen, { unread: true }])).toEqual([undefined, "unread"]);
  // As one that ended well, it settles in time, and stays away while it is snoozed.
  expect(sections([["quiet", old, seen]])).toMatchObject({ active: [], settled: ["quiet"] });
  expect(sections([["later", { snoozedUntil: now + DAY }, seen]])).toMatchObject({ active: [], snoozed: ["later"] });
});

it("keeps what is settled in sight while somebody begins a thread in it, and it stays settled", () => {
  const settled = { settled: true };
  const all: ReadonlyArray<Row> = [
    ["shop", settled],
    ["till", { ...settled, parentId: ProjectId.make("shop") }],
    ["yard", settled],
  ];
  const { active, settled: away } = sectionsWith(all, { begun: ["till"] });
  expect([shown(active), shown(away)]).toEqual([[["shop", ["till"]]], ["yard"]]);
  expect(active.map(({ isSettled, children }) => [isSettled, children[0]?.isSettled])).toEqual([[true, true]]);
});

it("does not settle a project while something goes on in it that an agent has begun", () => {
  expect(sections([["quiet", old, LEFT]])).toMatchObject({ active: ["quiet"], settled: [] });
});

it("keeps snoozed ones away until their time, the next first, unless something in them fails", () => {
  const until = (at: number) => ({ touchedAt: now - 30 * DAY, snoozedUntil: at });
  expect(
    sections([
      ["fresh", { touchedAt: now - 100 }],
      ["late", until(now + 2 * DAY)],
      ["soon", within("fresh", { ...until(now + 1), pin: 1 })],
      ["failed", until(now + 1)],
      ["inside", within("failed"), { state: "failed", unread: true }],
      // It comes back on top, however long ago somebody wrote there.
      ["back", until(now - 50)],
    ]),
  ).toEqual({
    pinned: [],
    active: ["back", "fresh", ["failed", ["inside"]]],
    snoozed: ["soon", "late"],
    settled: [],
  });
});

it("keeps one that needs an answer open, whatever a person or its age said of it", () => {
  const all = [
    ["quiet", old],
    ["done", { settled: true }],
    ["snoozed", { snoozedUntil: now + DAY }],
  ] as const;
  expect(sections(all)).toMatchObject({ active: [], snoozed: ["snoozed"], settled: ["done", "quiet"] });
  expect(sections(all, { asking: ["quiet", "done", "snoozed"] })).toEqual({
    pinned: [],
    active: ["done", "snoozed", "quiet"],
    snoozed: [],
    settled: [],
  });
});

it("marks what is asked in passing, and lets it neither wake nor hold anything", () => {
  const all = [
    ["open", {}],
    ["quiet", old],
    ["done", { settled: true }],
    ["snoozed", { snoozedUntil: now + DAY }],
  ] as const;
  const aside = all.map(([id]) => id);
  expect(sections(all, { aside })).toMatchObject({
    active: ["open"],
    snoozed: ["snoozed"],
    settled: ["done", "quiet"],
  });
  expect(sectionsWith(all, { aside }).active.map(({ mark }) => mark)).toEqual(["asks"]);
  expect(sectionsWith(all, { aside, asking: ["open"] }).active.map(({ mark }) => mark)).toEqual(["needsYou"]);
});

it("counts what a subagent asks for its project", () => {
  const [entry] = threadList({ ...known, requests: [questionOf("helper", true)] }, "");
  expect([...(entry?.waiting ?? [])]).toEqual(["helper"]);
});

const subscriptionOf = (id: string, problem: string | null, state: Subscription["state"] = { _tag: "Active" }) => ({
  threadId: ThreadId.make(id),
  state,
  problem: problem === null ? null : { message: problem, since: 1 },
});

it("does not settle a project that waits for events by itself, and tells when it cannot hear any", () => {
  const all = [["waits", old] as const, ["done", { ...old, settled: true }] as const];
  expect(sections(all, { listening: ["waits", "done"] })).toMatchObject({ active: ["waits"], settled: ["done"] });
  const entries = threadList(
    {
      ...known,
      subscriptions: [
        subscriptionOf("a", "down"),
        subscriptionOf("a", null),
        subscriptionOf("b", null),
        subscriptionOf("beside", null, { _tag: "Ended", at: 1, reason: "person", detail: null }),
      ],
      waits: waitsOf(known.threads, { a: [EVENT], b: [EVENT] }),
    },
    "",
  );
  expect(entries.map(({ listening }) => listening)).toEqual([{ a: "cannot" }, { b: "hears" }]);
});

const noEntry = (): never => {
  throw new Error("There is none");
};
const at = (threads: ReadonlyArray<Thread>) => firstOf(threadList({ ...known, threads }, "")[0] ?? noEntry());

it("leads to the first thread that is open, and to a closed one only where all are", () => {
  const closed = { ...thread("a", "old", 1), closedAt: 5 };
  expect(at([closed, thread("beside", "old", 2)])?.id).toBe("beside");
  expect(at([closed])?.id).toBe("a");
});

it("goes from project to project as the sidebar shows them, and stops at its ends", () => {
  const { settled, ...open } = sectionsWith([
    ["low", { touchedAt: now - 9 }],
    ["high", {}, EMPTY],
    ["in high", within("high", { touchedAt: now - 1 })],
    ["third", within("in high")],
    ["fourth", within("third")],
    ["pinned", { pin: 1 }],
    ["done", { settled: true }],
  ]);
  const names = (folds = {}, ancestors?: ReadonlySet<ProjectId>) =>
    inOrder(open, folds, ancestors).map((entry) => entry.project.id as string);
  // From the second level on they are folded at first, and what nobody has written in leads nowhere.
  expect(names()).toEqual(["pinned", "in high", "low"]);
  expect(names({ "in high": true })).toEqual(["pinned", "in high", "third", "low"]);
  expect(names({ "in high": true, third: true })).toEqual(["pinned", "in high", "third", "fourth", "low"]);
  // Active-route ancestors unfold automatically when not manually folded.
  expect(names({}, new Set([ProjectId.make("high"), ProjectId.make("in high"), ProjectId.make("third")]))).toEqual([
    "pinned",
    "in high",
    "third",
    "fourth",
    "low",
  ]);
  expect(names({ high: false })).toEqual(["pinned", "low"]);
  const entries = inOrder(open, {});
  const [pinned, inHigh, low] = entries;
  expect(beside(entries, pinned, 1)).toBe(inHigh);
  expect(beside(entries, inHigh, -1)).toBe(pinned);
  expect(beside(entries, low, 1)).toBeUndefined();
  expect(beside(entries, pinned, -1)).toBeUndefined();
  // From one that is not among them, or from none.
  expect(beside(entries, settled[0], 1)).toBe(pinned);
  expect(beside(entries, undefined, -1)).toBe(pinned);
});

it("sorts nested settled branches newest-first, resolves active ancestors, and reuses cached trees", () => {
  const parent = project("parent", now - 10, { isNamed: true, name: "Parent" });
  const oldDone = project("old-done", now - 100, { parentId: parent.id, settled: true, name: "Old" });
  const newDone = project("new-done", now - 200, { parentId: parent.id, settled: true, name: "New" });
  const child = project("child", now - 5, { parentId: parent.id, name: "Child" });
  const leaf = project("leaf", now - 1, { parentId: child.id, name: "Leaf" });
  const leafThread = thread("leaf-t", "leaf", now - 1);
  const snapshot = {
    projects: [parent, oldDone, newDone, child, leaf],
    threads: [
      thread("old-t", "old-done", now - 500),
      thread("new-t", "new-done", now - 2),
      thread("child-t", "child", now - 5),
      leafThread,
    ],
    older: [],
    requests: [],
    subscriptions: [],
    waits: [],
    outcomes: [],
    zones: [{ id: zone, name: "Zone", isUsual: true, settings: {} }],
    settings: {},
  };

  const first = sectionsOf(snapshot, now);
  expect(sectionsOf(snapshot, now)).toBe(first);
  expect(first.active[0]?.done.map((one) => one.project.id)).toEqual([newDone.id, oldDone.id]);

  const trees = treesOf(snapshot, now);
  expect(treesOf(snapshot, now)).toBe(trees);
  expect(branchOf(snapshot, leaf.id, now)?.project.id).toBe(leaf.id);

  const pinnedChild = project("pinned-child", now - 3, { parentId: parent.id, pin: 1, name: "Pinned child" });
  const pinnedChildThread = thread("pinned-child-t", "pinned-child", now - 3);
  const withPinned = {
    ...snapshot,
    projects: [...snapshot.projects, pinnedChild],
    threads: [...snapshot.threads, pinnedChildThread],
  };
  const sectionsWithPinned = sectionsOf(withPinned, now);

  const resolved = activeAncestorsIn(sectionsWithPinned, { threadId: leafThread.id });
  expect(resolved.activeId).toBe(leaf.id);
  expect([...resolved.ancestors]).toEqual([parent.id, child.id]);

  // Pinned children are displayed at the top level under Pinned, so their storage parent is not a displayed ancestor.
  const pinnedResolved = activeAncestorsIn(sectionsWithPinned, { threadId: pinnedChildThread.id });
  expect(pinnedResolved.activeId).toBe(pinnedChild.id);
  expect([...pinnedResolved.ancestors]).toEqual([]);
});

/** A subagent of `top`, unless another is named. */
const helper = (id: string, updatedAt: number, more: Partial<Thread> = {}, parent = "top"): Thread => ({
  ...thread(id, "old", updatedAt, parent),
  ...more,
});
const WORKS = { state: "running" } as const;
const FAILED = { state: "failed" } as const;
const top = thread("top", "old", 1);
const under = (all: ReadonlyArray<Thread>, asking: ReadonlyArray<string> = [], aside: ReadonlyArray<string> = []) =>
  helpersOf(
    standingOf(
      [top, ...all],
      [...asking.map((id) => questionOf(id, true)), ...aside.map((id) => questionOf(id, false))],
      waitsOf([top, ...all]),
    ),
    top,
  );
type Named = string | readonly [string, ReadonlyArray<Named>];
const names = ({ busy, atRest }: Helpers): ReadonlyArray<Named> =>
  [...busy, ...atRest].map((one) =>
    one.busy.length + one.atRest.length === 0 ? (one.thread.id as string) : [one.thread.id, names(one)],
  );

it("has the subagents first that wait for the person, then failed ones, those at work, and the last to rest", () => {
  const all = [
    helper("rested long ago", 10),
    helper("works", 90, WORKS),
    helper("failed", 20, FAILED),
    helper("rested just now", 80),
    helper("asks", 30, WORKS),
    helper("works too", 40, WORKS),
    helper("waits for a command", 50, LEFT),
  ];
  const { busy, atRest } = under(all, ["asks"]);
  expect(busy.map(({ thread: { id } }) => id)).toEqual(["asks", "failed", "works", "works too", "waits for a command"]);
  expect(atRest.map(({ thread: { id } }) => id)).toEqual(["rested just now", "rested long ago"]);
});

it("has what is asked in passing behind the work and before the rest, and not among those that are done", () => {
  const all = [helper("rests", 90), helper("asks", 10), helper("works", 5, WORKS), helper("works and asks", 6, WORKS)];
  const { busy, atRest } = under(all, [], ["asks", "works and asks"]);
  expect(busy.map(({ thread: { id } }) => id)).toEqual(["works", "works and asks", "asks"]);
  expect(atRest.map(({ thread: { id } }) => id)).toEqual(["rests"]);
  expect(marked([], top, [], ["top"])).toBe("asks");
  expect(marked([helper("one", 1, WORKS)], top, [], ["top"])).toBe("running");
});

it("moves no subagent that works because something happened in it", () => {
  const [one, two] = [helper("one", 1, WORKS), helper("two", 2, WORKS)];
  expect(names(under([one, two]))).toEqual(["one", "two"]);
  expect(names(under([{ ...one, updatedAt: 9 }, two]))).toEqual(["one", "two"]);
  expect(names(under([one, { ...two, updatedAt: 9 }]))).toEqual(["one", "two"]);
});

it("has subagents under the one that started them, which counts as they do while it rests", () => {
  const all = [
    helper("rests", 90),
    helper("rests over work", 10),
    helper("below", 20, {}, "rests over work"),
    helper("works", 30, WORKS, "below"),
    helper("rests over a question", 5),
    helper("asks", 6, WORKS, "rests over a question"),
  ];
  const found = under(all, ["asks"]);
  expect(names(found)).toEqual([
    ["rests over a question", ["asks"]],
    ["rests over work", [["below", ["works"]]]],
    "rests",
  ]);
});

const marked = (
  all: ReadonlyArray<Thread>,
  of: Thread = top,
  asking: ReadonlyArray<string> = [],
  aside: ReadonlyArray<string> = [],
) =>
  markOfThread(
    standingOf(
      [top, ...all],
      [...asking.map((id) => questionOf(id, true)), ...aside.map((id) => questionOf(id, false))],
      waitsOf([top, ...all]),
    ),
    of,
  );

it("says that a thread works while only its subagents do, and what one of them does by itself", () => {
  const middle = helper("middle", 1);
  const low = helper("low", 1, WORKS, "middle");
  expect(marked([helper("one", 1, WORKS)])).toBe("running");
  expect(marked([middle, low])).toBe("running");
  expect(marked([middle])).toBeUndefined();
  expect(marked([helper("one", 1, LEFT)])).toBe("awaits");
  expect(marked([middle, low], middle)).toBe("awaits");
  expect(marked([low], low)).toBe("running");
  expect(marked([low], low, ["low"])).toBe("needsYou");
  // A command waits for what the person types.
  const typed = { ...top, leftCalls: [{ callId: CallId.make("c"), tool: "bash", needsPerson: true as const }] };
  expect(markOfThread(standingOf([typed], [], []), typed)).toBe("needsYou");
  // Nobody is told by the server whether a person has looked at a subagent.
  expect(marked([], helper("one", 1, FAILED))).toBe("failed");
  expect(marked([], thread("other", "old", 1))).toBeUndefined();
  expect(marked([], { ...thread("other", "old", 1), ...FAILED })).toBe("hasFailed");
});

it("marks a failed thread whose subagent still runs as failedRunning instead of hiding it behind running", () => {
  const failed = { ...top, ...FAILED };
  const unreadFailed = { ...failed, unread: true };
  const running = helper("one", 1, WORKS);
  const middle = helper("middle", 1);
  const low = helper("low", 1, WORKS, "middle");
  // Seen or open failure with a direct or nested running subagent.
  expect(markOfThread(standingOf([failed, running], [], []), failed)).toBe("failedRunning");
  expect(markOfThread(standingOf([failed, middle, low], [], []), failed)).toBe("failedRunning");
  expect(markOfThread(standingOf([unreadFailed, running], [], []), unreadFailed, true)).toBe("failedRunning");
  // Unseen failure still reports failed (needsYou) when not open.
  expect(markOfThread(standingOf([unreadFailed, running], [], []), unreadFailed, false)).toBe("failed");
  // Project-level mark also surfaces failedRunning instead of running.
  const projectRow = sectionsOf(
    {
      ...known,
      zones: [],
      settings: {},
      projects: [project("old", 1)],
      threads: [failed, running],
    },
    1,
  ).active[0];
  expect(projectRow?.own).toBe("failedRunning");
  // A healthy parent with a running subagent stays running.
  expect(markOfThread(standingOf([top, running], [], []), top)).toBe("running");
});

it("leads to the first thread that is open also where all are old", () => {
  const lead = ThreadId.make("lead");
  const older = { projectId: ProjectId.make("old"), count: 4, lastAt: 3 };
  const ofOld = (more: Partial<typeof known>, leadsTo: ThreadId | null = lead) =>
    threadList({ ...known, threads: [], older: [{ ...older, leadsTo }], ...more }, "")[0] ?? noEntry();
  const alone = ofOld({});
  expect([alone.project.id, countIn(alone), alone.updatedAt, leadOf(alone)]).toEqual(["old", 4, 3, "lead"]);
  // One that has come since is what a person looks at.
  const joined = ofOld({ threads: [thread("a", "old", 9)] });
  expect([countIn(joined), joined.updatedAt, leadOf(joined)]).toEqual([4, 9, "a"]);
  // Going to a closed one would open it again.
  expect(leadOf(ofOld({}, null))).toBeUndefined();
  expect(leadOf(ofOld({ threads: [{ ...thread("lead", "old", 9), closedAt: 9 }] }))).toBeUndefined();
});

it("settles a project whose threads are all old as any other, and keeps one that is pinned in sight", () => {
  const ages = { touchedAt: 1 };
  const known40 = {
    zones: [],
    settings: {},
    projects: [project("rests", 1, ages), project("pinned", 1, { ...ages, pin: 1 })],
    threads: [thread("kept", "pinned", 1)],
    older: [{ projectId: ProjectId.make("rests"), count: 1, lastAt: 1, leadsTo: ThreadId.make("rest") }],
    requests: [],
    subscriptions: [],
    waits: [],
    outcomes: [],
  };
  const { pinned, settled } = sectionsOf(known40, 40 * DAY);
  expect([pinned, settled].map((all) => all.map(({ project: { id } }) => id))).toEqual([["pinned"], ["rests"]]);
});

const [ONE, TWO, THREE] = [ThreadId.make("one"), ThreadId.make("two"), ThreadId.make("three")];
const mergedIn = (id: ThreadId, ended = now - 2 * HOUR): Outcome => ({
  ...doneAt("all", ended),
  threadId: id,
  because: "#1 merged",
});
interface OfThreads extends Pick<
  Options,
  "asking" | "aside" | "listening" | "repeating" | "places" | "settleAfterDays"
> {
  readonly outcomes?: ReadonlyArray<Outcome>;
  readonly project?: Partial<Project>;
  readonly older?: Parameters<typeof sectionsOf>[0]["older"];
}
/** A project with these threads: `three` was the last to work, unless it is said otherwise. */
const threadsWith = (
  threads: Readonly<Record<string, Partial<Thread>>>,
  { asking = [], aside = [], listening = [], repeating = [], places, settleAfterDays, ...more }: OfThreads = {},
) => {
  const all = Object.entries(threads).map(([id, one]) =>
    Object.assign(thread(id, "all", id === THREE ? now - HOUR / 2 : now - 3 * HOUR), one),
  );
  const lists = {
    zones: [],
    settings: settleAfterDays === undefined ? {} : { settleAfterDays },
    projects: [project("all", now - 3 * HOUR, more.project)],
    threads: all,
    older: more.older ?? [],
    requests: [...asking.map((id) => questionOf(id, true)), ...aside.map((id) => questionOf(id, false))],
    subscriptions: [],
    waits: waitsOf(
      all,
      Object.fromEntries([...listening.map((id) => [id, [EVENT]]), ...repeating.map((id) => [id, [NIGHTLY]])]),
    ),
    outcomes: more.outcomes ?? [],
    places,
  };
  const sectioned = sectionsOf(lists, now);
  const branch = [...sectioned.pinned, ...sectioned.active, ...sectioned.settled][0] ?? noEntry();
  return {
    lists,
    branch,
    open: branch.threads.map(({ id }) => id),
    settled: branch.settled.map(({ id }) => id),
    says: Object.fromEntries(
      Object.entries(branch.ends).flatMap(([id, end]) =>
        end?.ending === undefined ? [] : [[id, endingWords(end.ending, now)]],
      ),
    ),
  };
};

it("has a thread below the others once its own work is done, and then among those that are settled", () => {
  const { open, settled, says, branch } = threadsWith(
    { one: {}, two: { updatedAt: now - 20 * 60_000 }, three: {}, four: { closedAt: 1, updatedAt: 1 } },
    { outcomes: [mergedIn(ONE), mergedIn(TWO, now - HOUR)] },
  );
  expect({ open, settled, says }).toEqual({
    open: ["three", "two"],
    settled: ["one", "four"],
    says: { two: "#1 merged · settles in 40m" },
  });
  expect(branch.ends[ONE]?.settledBecause).toBe("#1 merged");
});

it.each<[string, Partial<Thread>, OfThreads, string]>([
  ["works", { state: "running" }, {}, "still working"],
  ["waits for the person", {}, { asking: ["one"] }, "needs your answer"],
  ["asks what its agent goes on without", {}, { aside: ["one"] }, "has a question"],
  ["is not read", { unread: true }, {}, "not read yet"],
  ["has failed, and nobody has seen it", { state: "failed", unread: true }, {}, "last turn failed"],
  ["listens", {}, { listening: ["one"] }, "still waiting"],
  ["is woken by an automation", {}, { repeating: ["one"] }, "something is planned"],
])("never settles a thread by itself that %s, and says what is in the way", (_why, one, options, why) => {
  const ancient = { updatedAt: now - 30 * DAY, ...one };
  const { open, says } = threadsWith({ one: ancient, three: {} }, { ...options, outcomes: [mergedIn(ONE)] });
  expect(open).toContain("one");
  expect(says).toEqual({ one: `#1 merged · ${why}` });
  expect(threadsWith({ one: ancient, three: {} }, options).open).toContain("one");
});

it("settles threads after the days of their project, also in one that stays itself, but not the last one", () => {
  const quietFor8 = { updatedAt: now - 8 * DAY };
  const all = { one: quietFor8, two: quietFor8, three: {} };
  expect(threadsWith(all).settled).toEqual(["one", "two"]);
  expect(threadsWith(all, { settleAfterDays: 0 }).settled).toEqual([]);
  expect(threadsWith(all, { project: { settlesOnlyByHand: true } }).settled).toEqual(["one", "two"]);
  expect(threadsWith({ one: quietFor8, two: { updatedAt: 1 } }, { project: { pin: 1 } })).toMatchObject({
    open: ["one"],
    settled: ["two"],
  });
});

it("says nothing in a project of a thread alone, which goes with that", () => {
  const { branch, says } = threadsWith({ three: {} }, { outcomes: [doneAt("all", now), mergedIn(THREE)] });
  expect(says).toEqual({});
  expect(branch.ending?._tag).toBe("Leaving");
});

it("has a project go once a person has settled its last thread, unless one that is not at hand is open", () => {
  const threads = { one: { closedAt: now - DAY }, two: { closedAt: now - HOUR / 2 } };
  const { branch } = threadsWith(threads);
  expect(branch.ending === undefined ? undefined : endingWords(branch.ending, now)).toBe(
    "all threads settled · settles in 30m",
  );
  const older = { projectId: ProjectId.make("all"), count: 3, lastAt: 1, leadsTo: THREE };
  expect(threadsWith(threads, { older: [older] }).branch.ending).toBeUndefined();
});

it("keeps a project with a thread that the person has kept open", () => {
  const { branch, settled } = threadsWith(
    { one: { isKeptOpen: true, updatedAt: now - 30 * DAY }, three: { updatedAt: now - 29 * DAY } },
    { project: { touchedAt: 1 } },
  );
  expect({ settled, isSettled: branch.isSettled }).toEqual({ settled: ["three"], isSettled: false });
});

const drawn = (place: Places[ThreadId] | undefined, one: Partial<Thread> = {}) => {
  const places = place === undefined ? {} : { [ONE]: place };
  const { open, settled } = threadsWith({ one, three: {} }, { outcomes: [mergedIn(ONE)], places });
  return [open, settled];
};
it("leaves a thread where it is drawn until it may go, unless a person has settled it", () => {
  expect(drawn(undefined)).toEqual([["one", "three"], []]);
  expect(drawn("low")).toEqual([["three", "one"], []]);
  expect(drawn("away")).toEqual([["three"], ["one"]]);
  expect(drawn(undefined, { closedAt: 1 })).toEqual([["three"], ["one"]]);
  // It works again: that is so at once, and where it stands waits for nobody to be at it.
  expect(drawn("low", { state: "running" })).toEqual([["three", "one"], []]);
  expect(drawn("away", { state: "running" })).toEqual([["one", "three"], []]);
});

it("puts away a thread that has settled by itself, as one that a person has settled", () => {
  const { lists } = threadsWith({ one: {}, three: {} }, { outcomes: [mergedIn(ONE)] });
  expect([ONE, THREE].map((id) => putAwayBy(lists, id, now))).toEqual(["thread", undefined]);
});

it("counts nothing as planned in a project that only holds a thread", () => {
  const { branch } = threadsWith({ one: {}, three: {} }, { outcomes: [{ ...planned("all"), threadId: ONE }] });
  expect(plannedIn([branch])).toBe(0);
});
