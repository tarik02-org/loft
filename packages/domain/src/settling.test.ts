import { expect, it } from "@effect/vitest";

import { ProjectId } from "./Project.ts";
import type { Outcome } from "./ProjectOutcome.ts";
import { DAY, HOUR, doneByThreads, hoursAfterDone, isUnused, settlingOf, settlingOfThreads } from "./settling.ts";
import type { GoingThread } from "./settling.ts";
import { ThreadId } from "./Thread.ts";

const NOW = 100 * DAY;
const open = { settled: null, pin: null, snoozedUntil: null, reopenedAt: null, settlesOnlyByHand: false };
const quiet = {
  lastWord: NOW - 2 * DAY,
  goesOn: false,
  needsPerson: false,
  isLeftOpen: false,
  isUnused: false,
  days: 7,
  hoursAfterDone: 1,
  outcomes: [],
};
const projectId = ProjectId.make("project");
const done = (at: number, because = "#1 merged"): Outcome => ({ _tag: "Done", projectId, at, because });
const notYet: Outcome = { _tag: "NotYet", projectId, because: "#2 is open" };
const settled = (because: string) => ({ _tag: "Settled", by: { _tag: "Outcome", because } });
const leaving = (at: number, because = "#1 merged") => ({ _tag: "Leaving", because, at });
const held = (notYetBecause?: string, because = "#1 merged") => ({ _tag: "Held", because, notYet: notYetBecause });
const byPerson = { _tag: "Settled", by: { _tag: "Person" } };
const byDays = { _tag: "Settled", by: { _tag: "Days" } };

it("leaves as soon as its work is done, and settles as long after that or the last thing that happened as is said", () => {
  const after = (at: number, lastWord = quiet.lastWord, hours = 1) =>
    settlingOf(open, { ...quiet, lastWord, hoursAfterDone: hours, outcomes: [done(at)] }, NOW);
  expect(after(NOW)).toEqual(leaving(NOW + HOUR));
  expect(after(NOW - HOUR + 1)).toEqual(leaving(NOW + 1));
  expect(after(NOW - HOUR)).toEqual(settled("#1 merged"));
  expect(after(NOW - 3 * HOUR, NOW - 1)).toEqual(leaving(NOW - 1 + HOUR));
  expect(after(NOW - HOUR, undefined, 24)).toEqual(leaving(NOW + 23 * HOUR));
});

it("settles at once without a wait, whatever the clock of the device says", () => {
  expect(settlingOf(open, { ...quiet, hoursAfterDone: 0, outcomes: [done(NOW + 5000)] }, NOW)).toEqual(
    settled("#1 merged"),
  );
});

it("lets any that says not yet win, and goes by the last of those that say done", () => {
  const by = (...outcomes: ReadonlyArray<Outcome>) => settlingOf(open, { ...quiet, outcomes }, NOW);
  const [first, last] = [done(NOW - 3 * HOUR, "first"), done(NOW - 2 * HOUR, "last")];
  expect(by(last, first)).toEqual(settled("last"));
  expect(by(last, notYet, first)).toEqual(held("#2 is open", "last"));
  expect(by(first, done(NOW - 1, "now"))).toEqual(leaving(NOW - 1 + HOUR, "now"));
  expect(by(notYet)).toBeUndefined();
});

it("says that it is held by what goes on, also with no wait, and nothing where a person has said that it stays", () => {
  const by = (project: object, going: object) =>
    settlingOf(
      { ...open, ...project },
      { ...quiet, hoursAfterDone: 0, outcomes: [done(NOW - 2 * HOUR)], ...going },
      NOW,
    );
  expect(by({}, { goesOn: true })).toEqual(held());
  expect(by({}, { isLeftOpen: true })).toEqual(held());
  expect(by({ snoozedUntil: NOW + HOUR }, {})).toEqual(held());
  expect(by({ pin: 1 }, {})).toBeUndefined();
  expect(by({ settlesOnlyByHand: true }, {})).toBeUndefined();
  expect(by({}, { hoursAfterDone: null, goesOn: true })).toBeUndefined();
});

it("never settles one that a person opened again by what was done before, but by what is done since", () => {
  const by = (project: Partial<Parameters<typeof settlingOf>[0]>, at: number) =>
    settlingOf({ ...open, ...project }, { ...quiet, outcomes: [done(at)] }, NOW);
  const reopenedAt = NOW - DAY;
  expect(by({ settled: false, reopenedAt }, NOW - 2 * DAY)).toBeUndefined();
  // They have written there since, so nothing is said of it any more.
  expect(by({ reopenedAt }, NOW - 2 * DAY)).toBeUndefined();
  expect(by({ reopenedAt }, reopenedAt)).toBeUndefined();
  expect(by({ reopenedAt }, NOW - HOUR)).toEqual(settled("#1 merged"));
});

it("keeps to days what is left open, and what is not done", () => {
  const old = { ...quiet, lastWord: NOW - 8 * DAY };
  expect(settlingOf(open, { ...old, isLeftOpen: true, outcomes: [done(NOW - DAY)] }, NOW)).toEqual(byDays);
  expect(settlingOf(open, { ...old, outcomes: [notYet] }, NOW)).toEqual(byDays);
  expect(settlingOf(open, { ...old, hoursAfterDone: null, outcomes: [done(NOW)] }, NOW)).toEqual(byDays);
  expect(settlingOf(open, { ...old, goesOn: true }, NOW)).toBeUndefined();
  expect(settlingOf({ ...open, pin: 1 }, old, NOW)).toBeUndefined();
  expect(settlingOf(open, { ...old, days: 0 }, NOW)).toBeUndefined();
});

it("leaves it to the person where they say so, whatever its work has come to and however old it is", () => {
  const byHand = { ...open, settlesOnlyByHand: true };
  const old = { ...quiet, lastWord: NOW - 100 * DAY, outcomes: [done(NOW - 2 * HOUR)] };
  expect(settlingOf(open, old, NOW)).toEqual(settled("#1 merged"));
  expect(settlingOf(byHand, old, NOW)).toBeUndefined();
  expect(settlingOf(byHand, { ...old, outcomes: [] }, NOW)).toBeUndefined();
  expect(settlingOf({ ...byHand, settled: true }, old, NOW)).toEqual({ _tag: "Settled", by: { _tag: "Person" } });
});

const said = <A>(value: A) => ({ source: { kind: "global" as const, id: null, name: "" }, value });
it("waits an hour where no setting says anything, and never settles by its work where one turns that off", () => {
  const nothing = { settleWhenDone: undefined, settleDoneAfterHours: undefined };
  expect(hoursAfterDone(nothing)).toBe(1);
  expect(hoursAfterDone({ ...nothing, settleDoneAfterHours: said(0) })).toBe(0);
  expect(hoursAfterDone({ settleWhenDone: said(false), settleDoneAfterHours: said(24) })).toBeNull();
});

it("leaves one that nothing was ever in where it is, until a person is done with it", () => {
  const old = { ...quiet, lastWord: NOW - 100 * DAY, isUnused: true };
  expect(settlingOf(open, old, NOW)).toBeUndefined();
  expect(settlingOf({ ...open, settled: true }, old, NOW)).toEqual({ _tag: "Settled", by: { _tag: "Person" } });
});

it("knows by its threads, by those inside and by what was written that something was in one", () => {
  const made = { createdAt: 5, touchedAt: 5 };
  expect(isUnused(made, { threads: 0, inside: 0 })).toBe(true);
  expect(isUnused(made, { threads: 1, inside: 0 })).toBe(false);
  expect(isUnused(made, { threads: 0, inside: 1 })).toBe(false);
  // Somebody wrote in one that was inside, and is not any more.
  expect(isUnused({ createdAt: 5, touchedAt: 6 }, { threads: 0, inside: 0 })).toBe(false);
});

it("stays for as long as something is planned there, however old it is, until a person is done with it", () => {
  const planned: Outcome = { _tag: "NotYet", projectId, because: "Nightly is planned", isPlanned: true };
  const old = { ...quiet, lastWord: NOW - 100 * DAY };
  expect(settlingOf(open, { ...old, outcomes: [planned] }, NOW)).toBeUndefined();
  expect(settlingOf(open, { ...old, outcomes: [planned, done(NOW - DAY)] }, NOW)).toEqual(held("Nightly is planned"));
  expect(settlingOf({ ...open, settled: true }, { ...old, outcomes: [planned] }, NOW)).toEqual(byPerson);
});

it("is open again while a person has to answer there, though they said that they were done", () => {
  const byHand = { ...open, settled: true };
  expect(settlingOf(byHand, { ...quiet, goesOn: true }, NOW)).toEqual(byPerson);
  expect(settlingOf(byHand, { ...quiet, goesOn: true, needsPerson: true }, NOW)).toBeUndefined();
});

const threadId = (name: string) => ThreadId.make(name);
const thread = (name: string, more: Partial<GoingThread> = {}): GoingThread => ({
  id: threadId(name),
  parentId: null,
  closedAt: null,
  reopenedAt: null,
  isKeptOpen: false,
  updatedAt: NOW - 3 * HOUR,
  goesOn: false,
  asks: false,
  hasFailed: false,
  ...more,
});
const of = (name: string, outcome: Outcome): Outcome => ({ ...outcome, threadId: threadId(name) });
/** What becomes of `one` beside another one that works. */
const beside = (
  more: Partial<GoingThread>,
  outcomes: ReadonlyArray<Outcome>,
  others: ReadonlyArray<GoingThread> = [],
) =>
  settlingOfThreads(
    [thread("one", more), thread("busy", { goesOn: true }), ...others],
    { days: 7, hoursAfterDone: 1, outcomes },
    NOW,
  ).get(threadId("one"));
const mergedIn = (id: ThreadId): Outcome => ({ ...done(NOW - 2 * HOUR), threadId: id });
const MERGED = mergedIn(threadId("one"));

it("settles a thread by its own work, as long after that as a project, and by what is said of no other", () => {
  expect(beside({}, [MERGED])).toEqual(settled("#1 merged"));
  expect(beside({ updatedAt: NOW - 1 }, [MERGED])).toEqual(leaving(NOW - 1 + HOUR));
  expect(beside({}, [MERGED, of("one", notYet)])).toEqual(held("#2 is open"));
  expect(beside({}, [done(NOW - 2 * HOUR), of("busy", done(NOW - 2 * HOUR))])).toBeUndefined();
  expect(beside({ updatedAt: NOW - 8 * DAY }, [])).toEqual(byDays);
  expect(beside({ reopenedAt: NOW - HOUR }, [MERGED])).toBeUndefined();
  expect(beside({ isKeptOpen: true, updatedAt: NOW - 100 * DAY }, [MERGED])).toBeUndefined();
  expect(beside({ closedAt: 1, goesOn: true }, [])).toEqual(byPerson);
});

it.each<[string, Partial<GoingThread>, ReadonlyArray<GoingThread>?, ReadonlyArray<Outcome>?]>([
  ["goes on", { goesOn: true }],
  ["asks something", { asks: true }],
  ["has a subagent that goes on", {}, [thread("helper", { parentId: threadId("one"), goesOn: true })]],
  ["is tied to something that begins by itself", {}, [], [of("one", { ...notYet, isPlanned: true })]],
])("never settles a thread by itself that %s", (_why, more, others = [], outcomes = []) => {
  expect(beside({ ...more, updatedAt: NOW - 100 * DAY }, [MERGED, ...outcomes], others)?._tag).toBe("Held");
  expect(beside({ ...more, updatedAt: NOW - 100 * DAY }, outcomes, others)).toBeUndefined();
});

it("keeps the last open thread of a project, which goes with that", () => {
  const all = (...threads: ReadonlyArray<GoingThread>) => [
    ...settlingOfThreads(
      threads,
      { days: 7, hoursAfterDone: 1, outcomes: threads.map(({ id }) => mergedIn(id)) },
      NOW,
    ).keys(),
  ];
  expect(all(thread("only"))).toEqual([]);
  expect(all(thread("first", { updatedAt: NOW }), thread("second"))).toEqual(["second"]);
  expect(all(thread("closed", { closedAt: 1 }), thread("open"))).toEqual(["closed"]);
  // Something is still in the way of the other one.
  expect(all(thread("first", { goesOn: true }), thread("second"))).toEqual(["first", "second"]);
});

it("keeps the one open that settles last, and never has two change places as time goes by", () => {
  const all = [
    thread("early", { updatedAt: NOW - 3 * HOUR }),
    thread("late", { updatedAt: NOW - 4 * HOUR }),
    thread("quiet", { updatedAt: NOW - 7 * DAY - HOUR }),
  ];
  const outcomes = [of("early", done(NOW - 2.5 * HOUR)), of("late", done(NOW - HOUR))];
  const settledAt = (now: number, some = all) =>
    [...settlingOfThreads(some, { days: 7, hoursAfterDone: 1, outcomes }, now)].flatMap(([id, { _tag }]) =>
      _tag === "Settled" ? [id] : [],
    );
  const two = all.slice(0, 2);
  expect(settledAt(NOW - 1, two)).toEqual(["early"]);
  expect(settledAt(NOW, two)).toEqual(["early"]);
  expect(settledAt(NOW + 30 * DAY, two)).toEqual(["early"]);
  // By its days, it went before both.
  expect(settledAt(NOW)).toEqual(["early", "quiet"]);
});

it("has a project done once a person has settled its last thread", () => {
  const closed = [thread("one", { closedAt: 5 }), thread("two", { closedAt: 9 })];
  expect(doneByThreads(projectId, closed)).toEqual([done(9, "all threads settled")]);
  expect(doneByThreads(projectId, [...closed, thread("helper", { parentId: threadId("one") })])).toEqual([
    done(9, "all threads settled"),
  ]);
  expect(doneByThreads(projectId, [...closed, thread("three")])).toEqual([]);
  expect(doneByThreads(projectId, [])).toEqual([]);
});
