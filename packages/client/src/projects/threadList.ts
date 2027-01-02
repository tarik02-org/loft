import type { Preset } from "@loft/domain/Preset";
import type { CallId } from "@loft/domain/CallId";
import { groupsAmong, lineTo } from "@loft/domain/projectTree";
import type * as Settings from "@loft/domain/Settings";
import { isAwaited } from "@loft/domain/Request";
import type { Outcome } from "@loft/domain/ProjectOutcome";
import { countingOf, prepareSettlement } from "@loft/domain/settling";
import type { GoingThread, SettledBy, Settling } from "@loft/domain/settling";
import type * as Request from "@loft/domain/Request";
import type { Subscription } from "@loft/domain/Subscription";
import { isAtWork } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import type * as Project from "@loft/domain/Project";
import { kindOfWait, waitsWhile } from "@loft/domain/WaitsFor";
import type { ThreadWaits, WaitsFor } from "@loft/domain/WaitsFor";
import type * as Zone from "@loft/domain/Zone";
import * as SearchWords from "@loft/utils/SearchWords";

import { projectIndex, threadIndex, waitsByThread } from "#/projects/indexes.ts";
import { needsPerson } from "#/timeline/awaited.ts";

interface Facts {
  readonly asks: boolean;
  readonly goesOn: boolean;
  readonly repeats: boolean;
  /** First in card order, starting with the thread itself. */
  readonly needs: Thread.ThreadId | undefined;
  readonly running: number;
  readonly below: number;
}

type Awaited = Readonly<Partial<Record<Thread.ThreadId, ReadonlyArray<WaitsFor>>>>;

/** A project with its own threads, and how these do. All of it is plain data, by which `useOfWork` sees what has changed. */
export interface Entry {
  readonly project: Project.Project;
  /** Whether it is one to a person, and not the single thread that it was made for: `groupsAmong`. */
  readonly isProject: boolean;
  /** Those that are open and no subagents, in the order they were made. */
  readonly threads: ReadonlyArray<Thread.Thread>;
  /** The same of those that are settled, the last to work first. */
  readonly settled: ReadonlyArray<Thread.Thread>;
  /** What it has beside these, which nobody has looked at for long. */
  readonly older: Thread.OlderInProject | undefined;
  /** Of all of them, as far as they are at hand. */
  readonly subagents: ReadonlyArray<Thread.Thread>;
  /** The names of what it is inside of, from the top. */
  readonly within: ReadonlyArray<string>;
  readonly updatedAt: number;
  /** Those of its threads that wait for the person: for an answer, or for what they type into a command. */
  readonly waiting: ReadonlyArray<Thread.ThreadId>;
  readonly facts: Readonly<Partial<Record<Thread.ThreadId, Facts>>>;
  /** Those that events may wake, and whether all of them can be heard of now. */
  readonly listening: Readonly<Partial<Record<Thread.ThreadId, "hears" | "cannot">>>;
  /** What those wait for whose agents rest and go on by themselves with their work. */
  readonly awaited: Awaited;
}

type Standing = Pick<Entry, "facts" | "awaited">;

function indexAmong<R extends Known["requests"][number]>(
  allRequests: ReadonlyArray<R>,
  allWaits: Known["waits"],
  subscriptions: Known["subscriptions"] = [],
) {
  const asked = Map.groupBy(allRequests, ({ threadId }) => threadId);
  const waking = waitsByThread(allWaits);
  const cannot = new Set(
    subscriptions.flatMap(({ threadId, state, problem }) =>
      state._tag === "Active" && problem !== null ? [threadId] : [],
    ),
  );

  return (threads: Known["threads"]) => {
    const subagents = threads.filter(({ parent }) => parent !== null);
    const children = Map.groupBy(subagents, ({ parent }) => parent?.threadId);
    const facts: Partial<Record<Thread.ThreadId, Facts>> = {};
    const awaited: Partial<Record<Thread.ThreadId, ReadonlyArray<WaitsFor>>> = {};
    const listening: Partial<Record<Thread.ThreadId, "hears" | "cannot">> = {};

    const visit = (thread: Thread.Thread): Facts => {
      const { id, closedAt, state } = thread;
      const known = facts[id];
      if (known !== undefined) {
        return known;
      }
      const waits = waitsWhile(waking.get(id) ?? [], { isPutAway: closedAt !== null });
      const kinds = Object.groupBy(waits, kindOfWait);
      if (!isAtWork(thread) && kinds.work) {
        awaited[id] = kinds.work;
      }
      if (closedAt === null && cannot.has(id)) {
        listening[id] = "cannot";
      } else if (kinds.listens) {
        listening[id] = "hears";
      }

      const requests = asked.get(id);
      const asks = requests !== undefined && !requests.some(isAwaited);
      let needs = (requests !== undefined && !asks) || needsPerson(thread) ? id : undefined;
      let running = 0;
      let below = 0;
      for (const child of children.get(id) ?? []) {
        const family = visit(child);
        needs ??= family.needs;
        running += family.running + Number(isAtWork(child));
        below += family.below + 1;
      }
      const goesOn = state === "running" || thread.unread || waits.length > 0 || listening[id] !== undefined;
      const result = { asks, needs, running, below, goesOn, repeats: kinds.repeats !== undefined };
      facts[id] = result;
      return result;
    };
    const waiting = threads.flatMap((thread) => (visit(thread).needs === thread.id ? [thread.id] : []));
    return { facts, awaited, waiting, listening, subagents, children, asked };
  };
}

/** How these do, with all subagents among them. `requests` are the open ones. */
export const standingOf = <R extends Known["requests"][number]>(
  threads: Known["threads"],
  requests: ReadonlyArray<R>,
  waits: Known["waits"],
) => indexAmong(requests, waits)(threads);

interface Known {
  readonly projects: ReadonlyArray<Project.Project>;
  /** In the order they were made. */
  readonly threads: ReadonlyArray<Thread.Thread>;
  /** Those that have more than `threads` says. */
  readonly older: ReadonlyArray<Thread.OlderInProject>;
  /** The open ones. */
  readonly requests: ReadonlyArray<Pick<Request.Request, "threadId" | "ask">>;
  readonly subscriptions: ReadonlyArray<Pick<Subscription, "threadId" | "state" | "problem">>;
  readonly waits: ReadonlyArray<ThreadWaits>;
  readonly outcomes: ReadonlyArray<Outcome>;
}

/** The thread that a call has begun. A fork shows calls of the one that it was made from, too. */
export function begunBy(
  threads: ReadonlyArray<Thread.Thread>,
  { threadId, callId }: { readonly threadId: Thread.ThreadId; readonly callId: CallId },
): Thread.Thread | undefined {
  const begun = threads.find(({ startedBy }) => startedBy?.threadId === threadId && startedBy.callId === callId);
  const before = threads.find(({ id }) => id === threadId)?.forkedFrom?.threadId;
  return begun ?? (before === undefined ? undefined : begunBy(threads, { threadId: before, callId }));
}

/** Whether it was snoozed, and has come back without anybody looking at it since. */
export const isBack = ({ snoozedUntil }: Project.Project, now: number): boolean =>
  snoozedUntil !== null && snoozedUntil <= now;

/** What the order goes by: one that comes back does so on top. */
const placeOf = (project: Project.Project, now: number): number =>
  isBack(project, now) ? Math.max(project.touchedAt, project.snoozedUntil ?? 0) : project.touchedAt;

/** As people read where something is: `Meridian API / Billing`. */
export const pathOf = (names: ReadonlyArray<string>): string => names.join(" / ");

/** The same for a project itself, by what is known of all. */
export const fullName = (
  projects: ReadonlyMap<Project.ProjectId, Pick<Project.Project, "id" | "parentId" | "name">>,
  id: Project.ProjectId,
): string => pathOf(lineTo(projects, id).map(({ name }) => name));

const lastFirst = (threads: ReadonlyArray<Thread.Thread>): ReadonlyArray<Thread.Thread> =>
  threads.toSorted((one, other) => other.updatedAt - one.updatedAt);

/** All projects, the last one a person wrote in first. */
function entriesOf(
  { projects, threads, older, requests, subscriptions, waits }: Known,
  now: number,
  previous?: Growth,
): ReadonlyArray<Entry> {
  const standing = indexAmong(requests, waits, subscriptions);
  const known = projectIndex(projects).byId;
  const olderIn = new Map(older.map((one) => [one.projectId, one]));
  const ofProjects = threadIndex(threads).byProject;
  const before = previous?.known;
  const prior = before && threadIndex(before.threads).byProject;
  const changed = new Set<Thread.ThreadId>();
  const compare = <T extends { readonly threadId: Thread.ThreadId }>(
    one: ReadonlyArray<T>,
    other: ReadonlyArray<T>,
  ) => {
    if (one === other) {
      return;
    }
    const removed = new Set(one);
    for (const row of other) {
      if (!removed.delete(row)) {
        changed.add(row.threadId);
      }
    }
    for (const row of removed) {
      changed.add(row.threadId);
    }
  };
  if (before) {
    compare(before.requests, requests);
    compare(before.subscriptions, subscriptions);
    compare(before.waits, waits);
  }
  const groups = new Set(groupsAmong(projects, threads, older));
  return projects
    .map((project): Entry => {
      const old = previous?.plans.get(project.id)?.entry;
      const rows = ofProjects.get(project.id);
      if (
        old &&
        old.older === olderIn.get(project.id) &&
        old.isProject === groups.has(project) &&
        rows === prior?.get(project.id) &&
        !rows?.some(({ id }) => changed.has(id))
      ) {
        return old;
      }
      const all = rows ?? [];
      const own = all.filter(({ parent }) => parent === null);
      const { facts, awaited, waiting, listening, subagents } = standing(all);
      const more = olderIn.get(project.id);
      const times = [...all.map(({ updatedAt }) => updatedAt), ...(more === undefined ? [] : [more.lastAt])];
      return {
        facts,
        awaited,
        waiting,
        listening,
        subagents,
        project,
        isProject: groups.has(project),
        threads: own.filter(({ closedAt }) => closedAt === null),
        settled: lastFirst(own.filter(({ closedAt }) => closedAt !== null)),
        older: more,
        within: lineTo(known, project.parentId).map(({ name }) => name),
        updatedAt: times.length === 0 ? project.touchedAt : Math.max(...times),
      };
    })
    .toSorted((one, other) => placeOf(other.project, now) - placeOf(one.project, now));
}

/** All threads of one that are at hand, with those that are settled and subagents. */
export const membersOf = ({ threads, settled, subagents }: Entry): ReadonlyArray<Thread.Thread> => [
  ...threads,
  ...settled,
  ...subagents,
];

/** The thread that somebody who comes to a project is shown; none where none is at hand. */
export const firstOf = ({ threads, settled }: Entry): Thread.Thread | undefined => threads[0] ?? settled[0];

/** Whether nobody has said anything there yet. */
export const isEmpty = (entry: Entry): boolean => firstOf(entry) === undefined && entry.older === undefined;

/** How many threads it has but subagents, at hand or not. */
export const countIn = ({ threads, settled, older }: Entry): number =>
  Math.max(threads.length + settled.length, older?.count ?? 0);

/** The open thread that its row leads to, which may have to be asked for. */
export const leadOf = ({ threads, settled, older }: Entry): Thread.ThreadId | undefined => {
  const lead = threads[0]?.id ?? older?.leadsTo ?? undefined;
  return settled.some(({ id }) => id === lead) ? undefined : lead;
};

/**
 * Those with threads. The last one a person wrote in goes first. What agents do moves nothing: a list that jumps as they
 * work is one nobody finds anything in. A search looks at settled ones too.
 */
export function threadList(known: Known, query: string, now = 0): ReadonlyArray<Entry> {
  const words = SearchWords.of(query);
  return entriesOf(known, now).filter((entry) => {
    const text = [entry.project.name, ...entry.within, ...membersOf(entry).map(({ title }) => title)].join("\n");
    return !isEmpty(entry) && SearchWords.areIn(text, words);
  });
}

/** What a person would want to know of a project, or of folded ones: the first of these that is so. `needsYou` is loudest: a person has to answer. `awaits` goes on by itself. */
export type Mark = "needsYou" | "failed" | "unread" | "failedRunning" | "running" | "awaits" | "asks" | "hasFailed";
const MARKS = [
  "needsYou",
  "failed",
  "unread",
  "failedRunning",
  "running",
  "awaits",
  "asks",
  // Somebody has seen it, and nobody has gone on since.
  "hasFailed",
] as const satisfies ReadonlyArray<Mark>;

/**
 * Whether its agent ended a run that nobody has looked at. Where it goes on by itself that is not news yet, but a
 * failure is, unless that was a limit after which it goes on.
 */
export const isNews = (
  awaited: Awaited,
  { id, state, unread }: Pick<Thread.Thread, "id" | "state" | "unread">,
): boolean => unread && !(state === "failed" ? awaited[id]?.some(({ _tag }) => _tag === "Limit") : awaited[id]);

/** What a project waits for. What a subagent waits for is waited for with that. */
export const awaitedOf = ({ threads, settled, awaited }: Entry): ReadonlyArray<WaitsFor> =>
  [...threads, ...settled].flatMap(({ id }) => awaited[id] ?? []);

const markOf = (entry: Entry, now: number): Mark | undefined => {
  const all = membersOf(entry);
  return pressing([
    entry.waiting.length ? "needsYou" : undefined,
    all.some((one) => one.state === "failed" && isNews(entry.awaited, one)) ? "failed" : undefined,
    isBack(entry.project, now) || all.some((one) => isNews(entry.awaited, one)) ? "unread" : undefined,
    all.some(({ parent, id, state }) => !parent && state === "failed" && entry.facts[id]?.running)
      ? "failedRunning"
      : undefined,
    all.some(isAtWork) ? "running" : undefined,
    all.some(({ parent, id }) => !parent && entry.awaited[id]) ? "awaits" : undefined,
    all.some(({ id }) => entry.facts[id]?.asks) ? "asks" : undefined,
    entry.threads.some(({ state }) => state === "failed") ? "hasFailed" : undefined,
  ]);
};

/** The same of a single thread. One that is open is being looked at. */
export function markOfThread(
  { facts, awaited }: Standing,
  thread: Pick<Thread.Thread, "id" | "state" | "unread" | "parent" | "pendingFailover" | "slot">,
  isOpen = false,
): Mark | undefined {
  const { id, state, parent } = thread;
  if (facts[id]?.needs === id) {
    return "needsYou";
  }
  if (isAtWork(thread)) {
    return "running";
  }
  // The server does not say of a subagent whether somebody has looked at it, so one that failed always counts.
  if ((isNews(awaited, thread) || (state === "failed" && parent !== null)) && !isOpen) {
    return state === "failed" ? "failed" : "unread";
  }
  // As its project does, which has nothing but this mark for all of them.
  if (parent === null && facts[id]?.running) {
    return state === "failed" ? "failedRunning" : "running";
  }
  if (state === "failed" && !awaited[id]?.some(({ _tag }) => _tag === "Limit")) {
    return "hasFailed";
  }
  return awaited[id] !== undefined ? "awaits" : facts[id]?.asks ? "asks" : undefined;
}

/** What a row or a card says, including a subagent that needs a person. */
export function withHelpers(standing: Standing, thread: Thread.Thread, isOpen = false) {
  const facts = standing.facts[thread.id];
  const mark: Mark | undefined = facts?.needs === undefined ? markOfThread(standing, thread, isOpen) : "needsYou";
  return { mark, worksBelow: Boolean(facts?.running), awaited: standing.awaited[thread.id] ?? [] };
}

/** The most pressing one. */
export const pressing = (marks: ReadonlyArray<Mark | undefined>): Mark | undefined =>
  MARKS.find((mark) => marks.includes(mark));

/** What becomes of a project or a thread whose work is done, and that is still in the list. */
export type Ending =
  /** It settles at `at`, or as soon as it is let go. */
  | { readonly _tag: "Leaving"; readonly because: string; readonly at: number }
  /** `why` it does not: `needs your answer`. */
  | { readonly _tag: "Held"; readonly because: string; readonly why: string };

/**
 * Where a project or a thread stands that settles by itself: with a line on what becomes of it, below the others with that,
 * or among those that are settled. It goes there only as nobody is at it: `places.ts`.
 */
export type Place = "told" | "low" | "away";
export type Places = Readonly<Partial<Record<Project.ProjectId | Thread.ThreadId, Place>>>;

/** How one is that a person is done with, or whose work is. */
export interface End {
  readonly isSettled: boolean;
  /** What its work has come to, if it is settled because of that: `#12 merged`. */
  readonly settledBecause: string | undefined;
  readonly ending: Ending | undefined;
  /** Whether that is said in a line of its own, for which there has to be room. */
  readonly isTold: boolean;
  /** Whether it stands below the others. */
  readonly isLow: boolean;
}

/** A project with what is inside of it. It may be settled and in sight, as a thread is begun in it. */
export interface Branch extends Entry, End {
  /** What plugins know of its work. */
  readonly outcomes: ReadonlyArray<Outcome>;
  readonly children: ReadonlyArray<Branch>;
  /** Those inside that a person is done with. */
  readonly done: ReadonlyArray<Branch>;
  /** The same of its threads, but for those of which there is nothing to say. */
  readonly ends: Readonly<Partial<Record<Thread.ThreadId, End>>>;
  /** Of itself, and the most pressing of all inside too. */
  readonly own: Mark | undefined;
  readonly mark: Mark | undefined;
}

/** Whether it is out of the way for now. A failure does not wait, nor does an agent that needs an answer. */
const isSnoozed = ({ project, mark }: Pick<Branch, "project" | "mark">, now: number): boolean =>
  project.snoozedUntil !== null && project.snoozedUntil > now && mark !== "needsYou" && mark !== "failed";

/** What keeps one in the list whose work is done, the most pressing first. */
const HELD_BY: Readonly<Record<Mark, string>> = {
  needsYou: "needs your answer",
  failed: "last turn failed",
  unread: "not read yet",
  failedRunning: "last turn failed",
  running: "still working",
  awaits: "still waiting",
  asks: "has a question",
  hasFailed: "last turn failed",
};
const heldBy = ({ threads, listening, facts }: Entry, own: Mark | undefined): string | undefined =>
  own !== undefined
    ? HELD_BY[own]
    : Object.keys(listening).length > 0
      ? HELD_BY.awaits
      : Object.values(facts).some((one) => one?.repeats)
        ? "something is planned"
        : threads.some(({ isKeptOpen }) => isKeptOpen)
          ? "a thread is kept open"
          : undefined;
const threadHeldBy = (entry: Entry, thread: Thread.Thread): string | undefined => {
  const mark = markOfThread(entry, thread);
  return mark !== undefined
    ? HELD_BY[mark]
    : entry.listening[thread.id] !== undefined
      ? HELD_BY.awaits
      : entry.facts[thread.id]?.repeats
        ? "something is planned"
        : undefined;
};

/** Its threads, as far as they say whether a person is done with them. */
const goingIn = (entry: Entry): ReadonlyArray<GoingThread> =>
  membersOf(entry).map(({ id, parent, closedAt, reopenedAt, isKeptOpen, updatedAt, state }) => ({
    id,
    parentId: parent?.threadId ?? null,
    closedAt,
    reopenedAt: reopenedAt ?? null,
    isKeptOpen: isKeptOpen === true,
    updatedAt,
    goesOn: entry.facts[id]?.goesOn === true,
    asks: entry.facts[id]?.needs === id || entry.facts[id]?.asks === true,
    hasFailed: state === "failed" && parent === null,
  }));

/** What becomes of one that is still in the list, and what Loft itself knows that is in the way. */
function endingOf(settling: Settling | undefined, held: () => string | undefined): Ending | undefined {
  switch (settling?._tag) {
    case "Held":
      return { _tag: "Held", because: settling.because, why: held() ?? settling.notYet ?? "still open" };
    case "Leaving":
      return settling;
    case "Settled":
      return settling.by._tag === "Outcome" ? { _tag: "Leaving", because: settling.by.because, at: 0 } : undefined;
    case undefined:
      return undefined;
  }
}
/** The same of a project, with what is still open inside of it, which it can't leave behind. */
function endingWith(ending: Ending | undefined, inside: ReadonlyArray<Branch>): Ending | undefined {
  if (ending?._tag !== "Leaving") {
    return ending;
  }
  const { because, at } = ending;
  const ends = inside.map((one) => (one.ending?._tag === "Leaving" ? one.ending.at : undefined));
  return ends.includes(undefined)
    ? { _tag: "Held", because, why: "has open projects inside" }
    : { _tag: "Leaving", because, at: Math.max(at, ...ends.map((one) => one ?? 0)) };
}

/** Where something is drawn that is so by the rules: what goes by itself does so only as `places` says. */
function endAt(
  by: SettledBy | undefined,
  ending: () => Ending | undefined,
  places: Places | undefined,
  id: Project.ProjectId | Thread.ThreadId,
): End {
  const place = places?.[id];
  const isSettled = by !== undefined && (by._tag === "Person" || places === undefined || place === "away");
  const comes = isSettled ? undefined : ending();
  return {
    isSettled,
    settledBecause: isSettled && by._tag === "Outcome" ? by.because : undefined,
    ending: comes,
    isTold: comes !== undefined && (places === undefined || place === "told" || place === "low"),
    isLow: places === undefined ? comes?._tag === "Leaving" : place === "low",
  };
}
const lowLast = <One>(all: ReadonlyArray<One>, isLow: (one: One) => boolean): ReadonlyArray<One> => [
  ...all.filter((one) => !isLow(one)),
  ...all.filter(isLow),
];

const reasonOf = (settling: Settling | undefined): SettledBy | undefined =>
  settling?._tag === "Settled" ? settling.by : undefined;

/** One that is settled, where nothing wakes a thread from outside. */
const inPeace = (entry: Entry): Entry => ({
  ...entry,
  listening: {},
  awaited: Object.fromEntries(
    Object.entries(entry.awaited).flatMap(([id, waits = []]) => {
      const own = waitsWhile(waits, { isPutAway: true });
      return own.length === 0 ? [] : [[id, own] as const];
    }),
  ),
});

export interface Sections {
  /** In the order a person gave them, wherever they are inside of. */
  readonly pinned: ReadonlyArray<Branch>;
  /** Those at the top, with what is inside of each. */
  readonly active: ReadonlyArray<Branch>;
  /** The next to come back first, wherever they are inside of. */
  readonly snoozed: ReadonlyArray<Branch>;
  /** Those at the top. */
  readonly settled: ReadonlyArray<Branch>;
}

interface Configured extends Known {
  readonly zones: ReadonlyArray<Zone.Zone>;
  readonly presets?: ReadonlyArray<Preset>;
  readonly settings: Settings.Settings;
  /** Those that somebody has begun a thread in, and not sent it. */
  readonly begun?: ReadonlySet<string | null>;
  /** Where those are drawn that settle by themselves; without it, where they belong. */
  readonly places?: Places | undefined;
}

interface Trees {
  /** Those at the top that go on. */
  readonly open: ReadonlyArray<Branch>;
  readonly done: ReadonlyArray<Branch>;
}

/** Whether it is among those that are done: nobody has begun a thread in it, nor in anything inside. */
const isAway = ({ project, children, isSettled }: Branch, { begun }: Pick<Configured, "begun">): boolean =>
  isSettled && children.length === 0 && begun?.has(project.id) !== true;

/** Whether it has a place of its own in the sidebar's list, and not under what it is inside of. */
const apartIn = (one: Branch, known: Pick<Configured, "begun">, now: number): "snoozed" | "pinned" | undefined =>
  // Snoozed before settled: it is to come back, however old it gets.
  isSnoozed(one, now) ? "snoozed" : isAway(one, known) || one.project.pin === null ? undefined : "pinned";

interface Plan {
  readonly entry: Entry;
  readonly own: Mark | undefined;
  readonly decide: ReturnType<ReturnType<typeof prepareSettlement>>;
}

interface Growth {
  readonly known: Configured;
  readonly plans: Map<Project.ProjectId, Plan>;
  readonly branches: Map<Project.ProjectId, Branch>;
}

const growthFor = (known: Configured): Growth => ({ known, plans: new Map(), branches: new Map() });

// A plan depends on inherited settings, the full hierarchy and the clock. Only reuse it within that snapshot.
function priorGrowth(
  cache: ReadonlyArray<{ readonly growth: Growth; readonly now: number }>,
  known: Configured,
  now: number,
) {
  return cache.find(
    ({ growth: { known: old }, now: time }) =>
      time === now &&
      old.projects === known.projects &&
      old.settings === known.settings &&
      old.zones === known.zones &&
      old.presets === known.presets &&
      old.places === known.places,
  )?.growth;
}

const sameRows = <T>(one: ReadonlyArray<T>, other: ReadonlyArray<T>) =>
  one.length === other.length && one.every((row, i) => row === other[i]);

/** All projects, each under what it is inside of but those that `apart` takes. */
function grown(growth: Growth, previous: Growth | undefined, now: number, apart: (one: Branch) => boolean): Trees {
  const { known } = growth;
  const all = new Set(known.projects.map(({ id }) => id));
  const prepare = prepareSettlement(known, now);
  const entries = entriesOf(known, now, previous);

  const plans = entries.map((entry) => {
    const { project } = entry;
    const prior = previous?.plans.get(project.id);
    if (prior?.entry === entry) {
      return prior;
    }

    const own = markOf(entry, now);
    const decide = prepare(project, {
      threads: goingIn(entry),
      count: countIn(entry),
      lastWord: entry.updatedAt,
      hasLead: leadOf(entry) !== undefined,
      needsPerson: own === "needsYou",
      goesOn: (own !== undefined && own !== "asks" && own !== "hasFailed") || heldBy(entry, undefined) !== undefined,
    });
    return { entry, own, decide };
  });
  for (const plan of plans) {
    growth.plans.set(plan.entry.project.id, plan);
  }

  const inside = Map.groupBy(plans, ({ entry }) => {
    const { parentId } = entry.project;
    return parentId !== null && all.has(parentId) ? parentId : null;
  });

  const counted = countingOf(known.outcomes, (alone) => {
    const said = Map.groupBy(alone, ({ projectId }) => projectId);
    const settled = new Set<Project.ProjectId>();
    const visit = ({ entry, own, decide }: Plan): { blocks: boolean; mark: Mark | undefined } => {
      const { project } = entry;
      const children = (inside.get(project.id) ?? []).map(visit);
      const done =
        decide(said.get(project.id) ?? []).settling?._tag === "Settled" && !children.some((one) => one.blocks);
      const mark = pressing([done ? markOf(inPeace(entry), now) : own, ...children.map((one) => one.mark)]);
      const snoozed = isSnoozed({ project, mark }, now);
      if (done && !snoozed) {
        settled.add(project.id);
      }
      const blocks = !done && !snoozed && project.pin === null;
      return { blocks, mark: blocks ? mark : undefined };
    };
    for (const root of inside.get(null) ?? []) {
      visit(root);
    }
    return settled;
  });

  const said = Map.groupBy(counted, ({ projectId }) => projectId);
  // Shared outcomes may depend on activity elsewhere, even if the outcome list itself did not change.
  const reusable = counted === known.outcomes && previous?.known.outcomes === known.outcomes ? previous : undefined;
  const branch = ({ entry, own, decide }: Plan): Branch => {
    const { id, snoozedUntil } = entry.project;
    const { open, done } = grow(id);
    const old = reusable?.branches.get(id);
    if (old && reusable?.plans.get(id)?.entry === entry && sameRows(old.children, open) && sameRows(old.done, done)) {
      return old;
    }

    const { settling, ofThreads, outcomes } = decide(said.get(id) ?? []);
    const goesOn = open.filter((one) => !one.isSettled);
    // With something inside that goes on, it is not done, whatever was said of it.
    const end = endAt(
      goesOn.length === 0 ? reasonOf(settling) : undefined,
      () =>
        (snoozedUntil ?? 0) > now
          ? undefined
          : endingWith(
              endingOf(settling, () => heldBy(entry, own)),
              goesOn,
            ),
      known.places,
      id,
    );
    const ends: Partial<Record<Thread.ThreadId, End>> = {};
    for (const thread of [...entry.threads, ...entry.settled]) {
      const of = ofThreads.get(thread.id);
      if (of !== undefined || known.places?.[thread.id] !== undefined) {
        const ending = () => (end.isSettled ? undefined : endingOf(of, () => threadHeldBy(entry, thread)));
        ends[thread.id] = endAt(reasonOf(of), ending, known.places, thread.id);
      }
    }
    const isDone = (thread: Thread.Thread) => ends[thread.id]?.isSettled === true;
    const shown = end.isSettled ? inPeace(entry) : entry;
    const mine = end.isSettled ? markOf(shown, now) : own;
    return {
      ...shown,
      outcomes,
      threads: lowLast(
        entry.threads.filter((one) => !isDone(one)),
        (one) => ends[one.id]?.isLow === true,
      ),
      settled: lastFirst([...entry.threads.filter(isDone), ...entry.settled]),
      ends,
      children: open,
      done,
      own: mine,
      mark: pressing([mine, ...open.map(({ mark }) => mark)]),
      ...end,
    };
  };
  const grow = (id: Project.ProjectId | null): Trees => {
    const open: Branch[] = [];
    const done: Branch[] = [];
    for (const entry of inside.get(id) ?? []) {
      const one = branch(entry);
      growth.branches.set(one.project.id, one);
      if (!apart(one)) {
        (isAway(one, known) ? done : open).push(one);
      }
    }
    return {
      open: lowLast(open, ({ isLow }) => isLow),
      done: done.toSorted((one, other) => other.updatedAt - one.updatedAt),
    };
  };
  return grow(null);
}

interface TreeCacheEntry {
  readonly growth: Growth;
  readonly known: Configured;
  readonly now: number;
  readonly trees: Trees;
}

interface SectionsCacheEntry {
  readonly growth: Growth;
  readonly known: Configured;
  readonly now: number;
  readonly sections: Sections;
}

const CACHE_LIMIT = 4;

function cacheFor<Cached>() {
  const snapshots = new WeakMap<Configured["projects"], Cached[]>();
  return ({ projects }: Configured) => {
    let cache = snapshots.get(projects);
    if (cache === undefined) {
      cache = [];
      snapshots.set(projects, cache);
    }
    return cache;
  };
}

const treesFor = cacheFor<TreeCacheEntry>();
const sectionsFor = cacheFor<SectionsCacheEntry>();

const sameConfigured = (one: Configured, other: Configured): boolean =>
  one.projects === other.projects &&
  one.threads === other.threads &&
  one.older === other.older &&
  one.requests === other.requests &&
  one.subscriptions === other.subscriptions &&
  one.waits === other.waits &&
  one.outcomes === other.outcomes &&
  one.zones === other.zones &&
  one.presets === other.presets &&
  one.settings === other.settings &&
  one.places === other.places &&
  one.begun === other.begun;

function cachedTrees(known: Configured, now: number): TreeCacheEntry {
  const treeCache = treesFor(known);
  const index = treeCache.findIndex((entry) => entry.now === now && sameConfigured(entry.known, known));
  const hit = index === -1 ? undefined : treeCache[index];
  if (hit !== undefined) {
    if (index > 0) {
      treeCache.splice(index, 1);
      treeCache.unshift(hit);
    }
    return hit;
  }
  const growth = growthFor(known);
  const entry: TreeCacheEntry = {
    known,
    growth,
    now,
    trees: grown(growth, priorGrowth(treeCache, known, now), now, () => false),
  };
  treeCache.unshift(entry);
  if (treeCache.length > CACHE_LIMIT) {
    treeCache.pop();
  }
  return entry;
}

/** All projects as they are within each other, those that are done apart. */
export const treesOf = (known: Configured, now: number): Trees => cachedTrees(known, now).trees;

/** One project of all, with its threads and what is inside of it; nothing for one that is gone. */
export function branchOf(known: Configured, id: Project.ProjectId, now: number): Branch | undefined {
  const entry = cachedTrees(known, now);
  return entry.growth.branches.get(id);
}

/** Whether a thread is the only one that its project has, which then stands for it: what is done to it is done to that. */
export const isAlone = (branch: Branch): boolean => countIn(branch) <= 1;
/** How a thread is, by what is known of its project. */
export const endOf = (branch: Branch, { id, closedAt }: Pick<Thread.Thread, "id" | "closedAt">): End | undefined =>
  isAlone(branch) && closedAt === null ? branch : branch.ends[id];

/** The sidebar's list. A project is in one place of it: under its parent, unless it is pinned or snoozed. */
export function sectionsOf(known: Configured, now: number): Sections {
  const sectionsCache = sectionsFor(known);
  const index = sectionsCache.findIndex((entry) => entry.now === now && sameConfigured(entry.known, known));
  const hit = index === -1 ? undefined : sectionsCache[index];
  if (hit !== undefined) {
    if (index > 0) {
      sectionsCache.splice(index, 1);
      sectionsCache.unshift(hit);
    }
    return hit.sections;
  }
  const pinned: Branch[] = [];
  const snoozed: Branch[] = [];
  const growth = growthFor(known);
  const { open, done } = grown(growth, priorGrowth(sectionsCache, known, now), now, (one) => {
    const place = apartIn(one, known, now);
    if (place !== undefined) {
      (place === "pinned" ? pinned : snoozed).push(one);
    }
    return place !== undefined;
  });
  const sections: Sections = {
    pinned: pinned.toSorted((one, other) => (one.project.pin ?? 0) - (other.project.pin ?? 0)),
    active: open,
    snoozed: snoozed.toSorted((one, other) => (one.project.snoozedUntil ?? 0) - (other.project.snoozedUntil ?? 0)),
    settled: done,
  };
  sectionsCache.unshift({ known, growth, now, sections });
  if (sectionsCache.length > CACHE_LIMIT) {
    sectionsCache.pop();
  }
  return sections;
}

/** Whether a thread is left in peace, as the server has it in `PutAway`. */
export function putAwayBy(known: Configured, id: Thread.ThreadId, now: number): Thread.PutAwayBy | undefined {
  const thread = threadIndex(known.threads).byId.get(id);
  if (thread === undefined || thread.state === "running") {
    return undefined;
  }
  const branch = everyBranch(Object.values(sectionsOf(known, now)).flat()).find(
    ({ project }) => project.id === thread.projectId,
  );
  return branch?.ends[id]?.isSettled === true
    ? "thread"
    : branch?.isSettled === true && (branch.project.snoozedUntil ?? 0) <= now
      ? "project"
      : undefined;
}

/** Whether an agent keeps one open whatever a person says: it works, or needs an answer. That goes for all it is inside of. */
const staysOpen = (branch: Pick<Branch, "waiting" | "children" | "threads" | "settled" | "subagents">): boolean =>
  branch.waiting.length > 0 ||
  [...branch.threads, ...branch.settled, ...branch.subagents].some(({ state }) => state === "running") ||
  branch.children.some(staysOpen);

/** How many automations rest once these are settled, with all inside of them that a person can settle. */
export const plannedIn = (branches: ReadonlyArray<Branch>): number =>
  branches.reduce(
    (count, branch) =>
      count +
      plannedIn(branch.children) +
      (staysOpen(branch) ? 0 : branch.outcomes.filter((one) => one._tag === "NotYet" && one.isPlanned === true).length),
    0,
  );

/** Which of them come first. Those that wait for something of their own count as at work. */
const PLACES: Readonly<Record<Mark, number>> = {
  needsYou: 0,
  failed: 1,
  unread: 2,
  failedRunning: 3,
  running: 4,
  awaits: 4,
  asks: 5,
  hasFailed: 6,
};
const AT_REST = 7;

interface Placed {
  readonly thread: Pick<Thread.Thread, "updatedAt">;
  /** The most pressing mark of it and of all subagents below it; none if all of that rests. */
  readonly press: Mark | undefined;
}

/**
 * The most pressing first, and of those at rest the last to work. The others stay as they were given, in the order they
 * were made: rows that jump while agents work are ones nobody can press.
 */
export function byPress(one: Placed, other: Placed): number {
  const [first, second] = [one, other].map(({ press }) => (press === undefined ? AT_REST : PLACES[press]));
  return (
    (first ?? AT_REST) - (second ?? AT_REST) ||
    (one.press === undefined ? other.thread.updatedAt - one.thread.updatedAt : 0)
  );
}

/** The subagents of a thread, by `byPress`. */
export interface Helpers {
  readonly busy: ReadonlyArray<Helper>;
  readonly atRest: ReadonlyArray<Helper>;
}
/** A subagent, with those that it has started itself. */
export interface Helper extends Helpers, Placed {
  readonly thread: Thread.Thread;
}

export function helpersOf(standing: ReturnType<typeof standingOf>, { id }: Pick<Thread.Thread, "id">): Helpers {
  const all = (standing.children.get(id) ?? [])
    .map((thread): Helper => {
      const { busy, atRest } = helpersOf(standing, thread);
      const press = pressing([markOfThread(standing, thread), ...busy.map((helper) => helper.press)]);
      return { thread, press, busy, atRest };
    })
    .toSorted(byPress);
  return {
    busy: all.filter(({ press }) => press !== undefined),
    atRest: all.filter(({ press }) => press === undefined),
  };
}

/** Which projects somebody has folded, or unfolded, against how they are at first. */
export type Folds = Readonly<Record<string, boolean>>;

/** From this level on, what is inside is folded at first. */
export const FOLDED_FROM = 2;

export const NO_ANCESTORS: ReadonlySet<Project.ProjectId> = new Set();

export const defaultUnfolded = (
  branch: Pick<Branch, "isSettled"> & { readonly project: Pick<Project.Project, "id"> },
  level: number,
  activeAncestors?: ReadonlySet<Project.ProjectId>,
): boolean => (!branch.isSettled && level < FOLDED_FROM) || activeAncestors?.has(branch.project.id) === true;

export const isUnfolded = (
  folds: Folds,
  { id }: Pick<Project.Project, "id">,
  level: number,
  defaultOpen = level < FOLDED_FROM,
): boolean => folds[id] ?? defaultOpen;

/** What the address says of where the person is. */
export interface Whereabouts {
  readonly projectId?: string | undefined;
  readonly threadId?: string | undefined;
}

export const isAt = (branch: Branch, { threadId, projectId }: Whereabouts): boolean =>
  branch.project.id === projectId || membersOf(branch).some(({ id }) => id === threadId);

/** The currently active project and its strict displayed ancestors in the sidebar tree (respecting pinned/snoozed hoisting). */
export function activeAncestorsIn(
  sections: Pick<Sections, "pinned" | "active" | "snoozed" | "settled">,
  at: Whereabouts,
): { readonly activeId: Project.ProjectId | undefined; readonly ancestors: ReadonlySet<Project.ProjectId> } {
  if (at.projectId === undefined && at.threadId === undefined) {
    return { activeId: undefined, ancestors: NO_ANCESTORS };
  }
  const walk = (
    branches: ReadonlyArray<Branch>,
    trail: ReadonlyArray<Project.ProjectId>,
  ): { readonly activeId: Project.ProjectId; readonly ancestors: ReadonlySet<Project.ProjectId> } | undefined => {
    for (const one of branches) {
      if (isAt(one, at)) {
        return { activeId: one.project.id, ancestors: trail.length === 0 ? NO_ANCESTORS : new Set(trail) };
      }
      const next = [...trail, one.project.id];
      const found = walk(one.children, next) ?? walk(one.done, next);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };
  return (
    walk(sections.pinned, []) ??
    walk(sections.active, []) ??
    walk(sections.snoozed, []) ??
    walk(sections.settled, []) ?? { activeId: undefined, ancestors: NO_ANCESTORS }
  );
}

/** What all in these wait for. */
export const awaitedIn = (all: ReadonlyArray<Branch>): ReadonlyArray<WaitsFor> => everyBranch(all).flatMap(awaitedOf);

/** Those that somebody has written in, also if all of that is settled, from the top of the sidebar to its end, without those in folded ones. */
export function inOrder(
  { pinned, active }: Pick<Sections, "pinned" | "active">,
  folds: Folds,
  activeAncestors?: ReadonlySet<Project.ProjectId>,
): ReadonlyArray<Branch> {
  const walk = (all: ReadonlyArray<Branch>, level: number): ReadonlyArray<Branch> =>
    all.flatMap((one) => [
      ...(isEmpty(one) ? [] : [one]),
      ...(isUnfolded(folds, one.project, level, defaultUnfolded(one, level, activeAncestors))
        ? walk(one.children, level + 1)
        : []),
    ]);
  return [...walk(pinned, 1), ...walk(active, 1)];
}

/** All in these with what is inside of them. */
export const everyBranch = (all: ReadonlyArray<Branch>): ReadonlyArray<Branch> =>
  all.flatMap((one) => [one, ...everyBranch(one.children), ...everyBranch(one.done)]);

/** All of these with what goes on inside of them. */
export const openIn = (branches: ReadonlyArray<Branch>): ReadonlyArray<Branch> =>
  branches.flatMap((branch) => [branch, ...openIn(branch.children)]);

/** All that somebody is done with: at the top, and within others. */
export const settledIn = ({ pinned, active, snoozed, settled }: Sections): ReadonlyArray<Branch> =>
  everyBranch([...pinned, ...active, ...snoozed, ...settled]).filter(({ isSettled }) => isSettled);

/** The one before or after another. Who is in none of them comes to the first. */
export function beside(entries: ReadonlyArray<Branch>, current: Branch | undefined, step: 1 | -1): Branch | undefined {
  const at = entries.findIndex(({ project }) => project.id === current?.project.id);
  return at === -1 ? entries[0] : entries[at + step];
}
