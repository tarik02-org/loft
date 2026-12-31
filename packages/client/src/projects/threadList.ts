import type { CallId } from "@loft/domain/CallId";
import { byId, lineTo } from "@loft/domain/projectTree";
import type * as Settings from "@loft/domain/Settings";
import { isAwaited } from "@loft/domain/Request";
import type { Outcome } from "@loft/domain/ProjectOutcome";
import {
  SETTLE_AFTER_DAYS,
  countingOf,
  doneByThreads,
  hoursAfterDone,
  isUnused,
  settlingOf,
  settlingOfThreads,
} from "@loft/domain/settling";
import type { GoingThread, SettledBy, Settling } from "@loft/domain/settling";
import type * as Request from "@loft/domain/Request";
import type { Subscription } from "@loft/domain/Subscription";
import type * as Thread from "@loft/domain/Thread";
import type * as Project from "@loft/domain/Project";
import { kindOfWait, waitsWhile } from "@loft/domain/WaitsFor";
import type { ThreadWaits, WaitsFor } from "@loft/domain/WaitsFor";
import type * as Zone from "@loft/domain/Zone";
import * as SearchWords from "@loft/utils/SearchWords";

import { needsPerson } from "#/timeline/awaited.ts";
import { settingsFor } from "#/settings/settingsFor.ts";

const closedIn = (threads: ReadonlyArray<Thread.Thread>): ReadonlySet<Thread.ThreadId> =>
  new Set(threads.flatMap(({ id, closedAt }) => (closedAt === null ? [] : [id])));
/** What still wakes each of these: what one hears of that a person has settled rests until it is open again, and holds up nothing. */
function wakingOf(
  threads: ReadonlyArray<Thread.Thread>,
  waits: ReadonlyArray<ThreadWaits>,
): ReadonlyArray<ThreadWaits> {
  const closed = closedIn(threads);
  return waits.map(({ threadId, waits: all }) => ({
    threadId,
    waits: waitsWhile(all, { isPutAway: closed.has(threadId) }),
  }));
}

type Awaited = Readonly<Partial<Record<Thread.ThreadId, ReadonlyArray<WaitsFor>>>>;

/** A project with its own threads, and how these do. All of it is plain data, by which `useOfWork` sees what has changed. */
export interface Entry {
  readonly project: Project.Project;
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
  /** Those that ask something, though their agents go on without an answer. */
  readonly asking: ReadonlyArray<Thread.ThreadId>;
  /** Those that events may wake, and whether all of them can be heard of now. */
  readonly listening: Readonly<Partial<Record<Thread.ThreadId, "hears" | "cannot">>>;
  /** What those wait for whose agents rest and go on by themselves with their work. */
  readonly awaited: Awaited;
  /** Those that something wakes again and again. */
  readonly repeating: ReadonlyArray<Thread.ThreadId>;
  /** Those that work, wait for anything, or that nobody has looked at since they did. */
  readonly going: ReadonlyArray<Thread.ThreadId>;
  /** What plugins know of its work. */
  readonly outcomes: ReadonlyArray<Outcome>;
  /** What they know of the work of single threads. */
  readonly ofThreads: ReadonlyArray<Outcome>;
}

/** What the marks of threads go by. */
type Standing = Pick<Entry, "subagents" | "waiting" | "asking" | "awaited">;

/** How these do, with all subagents among them. `requests` are the open ones. */
export function standingOf(
  threads: ReadonlyArray<Thread.Thread>,
  requests: ReadonlyArray<Pick<Request.Request, "threadId" | "ask">>,
  waits: ReadonlyArray<ThreadWaits>,
): Standing {
  const waited = new Set(requests.filter(isAwaited).map(({ threadId }) => threadId));
  const asked = new Set(requests.map(({ threadId }) => threadId).filter((id) => !waited.has(id)));
  const resting = new Set(threads.flatMap(({ id, state }) => (state === "running" ? [] : [id])));
  return {
    subagents: threads.filter(({ parent }) => parent !== null),
    waiting: threads.filter((thread) => waited.has(thread.id) || needsPerson(thread)).map(({ id }) => id),
    asking: threads.map(({ id }) => id).filter((id) => asked.has(id)),
    awaited: Object.fromEntries(
      wakingOf(threads, waits).flatMap(({ threadId, waits: all }) => {
        const work = resting.has(threadId) ? all.filter((one) => kindOfWait(one) === "work") : [];
        return work.length === 0 ? [] : [[threadId, work] as const];
      }),
    ),
  };
}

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
  { projects, threads, older, requests, subscriptions, waits, outcomes }: Known,
  now: number,
): ReadonlyArray<Entry> {
  const waking = wakingOf(threads, waits);
  const closed = closedIn(threads);
  const listening = new Map<Thread.ThreadId, "hears" | "cannot">(
    waking.flatMap(({ threadId, waits: all }) =>
      all.some((one) => kindOfWait(one) === "listens") ? [[threadId, "hears"] as const] : [],
    ),
  );
  for (const { threadId, state, problem } of subscriptions) {
    if (state._tag === "Active" && problem !== null && !closed.has(threadId)) {
      listening.set(threadId, "cannot");
    }
  }
  const repeating = new Set(
    waking.flatMap(({ threadId, waits: all }) => (all.some((one) => kindOfWait(one) === "repeats") ? [threadId] : [])),
  );
  const waited = new Set(waking.flatMap(({ threadId, waits: all }) => (all.length > 0 ? [threadId] : [])));
  const outcomesOf = Map.groupBy(outcomes, ({ projectId }) => projectId);
  const known = byId(projects);
  const olderIn = new Map(older.map((one) => [one.projectId, one]));
  const ofProjects = Map.groupBy(threads, ({ projectId }) => projectId);
  return projects
    .map((project): Entry => {
      const all = ofProjects.get(project.id) ?? [];
      const own = all.filter(({ parent }) => parent === null);
      const said = outcomesOf.get(project.id) ?? [];
      const more = olderIn.get(project.id);
      const times = [...all.map(({ updatedAt }) => updatedAt), ...(more === undefined ? [] : [more.lastAt])];
      return {
        ...standingOf(all, requests, waits),
        project,
        threads: own.filter(({ closedAt }) => closedAt === null),
        settled: lastFirst(own.filter(({ closedAt }) => closedAt !== null)),
        older: more,
        within: lineTo(known, project.parentId).map(({ name }) => name),
        updatedAt: times.length === 0 ? project.touchedAt : Math.max(...times),
        listening: Object.fromEntries(
          all.flatMap(({ id }) => {
            const state = listening.get(id);
            return state === undefined ? [] : [[id, state] as const];
          }),
        ),
        repeating: all.flatMap(({ id }) => (repeating.has(id) ? [id] : [])),
        going: all.flatMap(({ id, state, unread }) =>
          state === "running" || unread || waited.has(id) || listening.has(id) ? [id] : [],
        ),
        outcomes: said.filter(({ threadId }) => threadId === undefined),
        ofThreads: said.filter(({ threadId }) => threadId !== undefined),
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

/** The thread that a project is called as, which may have to be asked for; none once somebody has named the project. */
export const namesakeOf = ({
  project: { name, isNamed },
  threads,
  settled,
  older,
}: Pick<Entry, "project" | "threads" | "settled" | "older">): Thread.ThreadId | undefined => {
  if (isNamed) {
    return undefined;
  }
  const known = [...threads, ...settled];
  const old = older?.namesake ?? undefined;
  // One that is known has the title that it has now.
  return known.find(({ title }) => title === name)?.id ?? (known.some(({ id }) => id === old) ? undefined : old);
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
export type Mark = "needsYou" | "failed" | "unread" | "running" | "awaits" | "asks" | "hasFailed";
const MARKS = [
  "needsYou",
  "failed",
  "unread",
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
  return entry.waiting.length > 0
    ? "needsYou"
    : all.some((thread) => thread.state === "failed" && isNews(entry.awaited, thread))
      ? "failed"
      : isBack(entry.project, now) || all.some((thread) => isNews(entry.awaited, thread))
        ? "unread"
        : all.some(({ state }) => state === "running")
          ? "running"
          : awaitedOf(entry).length > 0
            ? "awaits"
            : entry.asking.length > 0
              ? "asks"
              : entry.threads.some(({ state }) => state === "failed")
                ? "hasFailed"
                : undefined;
};

/** Whether an agent works that one below it has started, or one of theirs. */
const worksBelow = ({ subagents }: Pick<Entry, "subagents">, id: Thread.ThreadId): boolean =>
  subagents.some(
    ({ id: below, parent, state }) =>
      parent?.threadId === id && (state === "running" || worksBelow({ subagents }, below)),
  );

/** The same of a single thread. One that is open is being looked at. */
export function markOfThread(
  { subagents, waiting, asking, awaited }: Standing,
  thread: Pick<Thread.Thread, "id" | "state" | "unread" | "parent">,
  isOpen = false,
): Mark | undefined {
  const { id, state, parent } = thread;
  if (waiting.includes(id)) {
    return "needsYou";
  }
  if (state === "running") {
    return "running";
  }
  // The server does not say of a subagent whether somebody has looked at it, so one that failed always counts.
  if ((isNews(awaited, thread) || (state === "failed" && parent !== null)) && !isOpen) {
    return state === "failed" ? "failed" : "unread";
  }
  // As its project does, which has nothing but this mark for all of them.
  if (parent === null && worksBelow({ subagents }, id)) {
    return "running";
  }
  return awaited[id] !== undefined
    ? "awaits"
    : asking.includes(id)
      ? "asks"
      : state === "failed"
        ? "hasFailed"
        : undefined;
}

/** The most pressing one. */
export const pressing = (marks: ReadonlyArray<Mark | undefined>): Mark | undefined =>
  MARKS.find((mark) => marks.includes(mark));

/** The most pressing one of all in these. */
export const markIn = (all: ReadonlyArray<Branch>): Mark | undefined => pressing(all.map(({ mark }) => mark));

/** Whether events may wake a thread of it, and all of them can be heard of now. */
export const listeningOf = ({ listening }: Entry): "hears" | "cannot" | undefined =>
  Object.keys(listening).length === 0 ? undefined : Object.values(listening).includes("cannot") ? "cannot" : "hears";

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
const isSnoozed = ({ project, mark }: Branch, now: number): boolean =>
  project.snoozedUntil !== null && project.snoozedUntil > now && mark !== "needsYou" && mark !== "failed";

/** What keeps one in the list whose work is done, the most pressing first. */
const HELD_BY: Readonly<Record<Mark, string>> = {
  needsYou: "needs your answer",
  failed: "last turn failed",
  unread: "not read yet",
  running: "still working",
  awaits: "still waiting",
  asks: "has a question",
  hasFailed: "last turn failed",
};
const heldBy = ({ threads, listening, repeating }: Entry, own: Mark | undefined): string | undefined =>
  own !== undefined
    ? HELD_BY[own]
    : Object.keys(listening).length > 0
      ? HELD_BY.awaits
      : repeating.length > 0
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
      : entry.repeating.includes(thread.id)
        ? "something is planned"
        : undefined;
};

/** Its threads, as far as they say whether a person is done with them. */
const goingIn = (entry: Entry): ReadonlyArray<GoingThread> => {
  const [going, asking] = [new Set(entry.going), new Set([...entry.waiting, ...entry.asking])];
  return membersOf(entry).map(({ id, parent, closedAt, reopenedAt, isKeptOpen, updatedAt, state }) => ({
    id,
    parentId: parent?.threadId ?? null,
    closedAt,
    reopenedAt: reopenedAt ?? null,
    isKeptOpen: isKeptOpen === true,
    updatedAt,
    goesOn: going.has(id),
    asks: asking.has(id),
    hasFailed: state === "failed" && parent === null,
  }));
};
/** How long the settings of a place have what is done wait. */
const waitsIn = (said: Settings.Resolved) => ({
  days: said.settleAfterDays?.value ?? SETTLE_AFTER_DAYS,
  hoursAfterDone: hoursAfterDone(said),
});

/**
 * Whether a person is done with it by itself, or its work is: they said so, its work is done, or nothing has happened for
 * so many days. One that works, waits for events, for a command, for a limit or to be looked at, that something wakes
 * again and again, or that is pinned does not settle by itself, and one that needs an answer not even when it was said.
 * What an agent asks and goes on without holds up only what its work has come to.
 */
function settlingIn(
  entry: Entry,
  own: Mark | undefined,
  said: Settings.Resolved,
  /** How many are directly inside of it, wherever they are shown. */
  inside: number,
  now: number,
): Settling | undefined {
  const { project, threads, asking, repeating, outcomes } = entry;
  const mark = markOf({ ...entry, asking: [] }, now);
  const needsYou = own === "needsYou";
  return settlingOf(
    project,
    {
      lastWord: Math.max(project.touchedAt, entry.updatedAt),
      needsPerson: needsYou,
      goesOn:
        needsYou ||
        (mark !== undefined && mark !== "hasFailed") ||
        Object.keys(entry.listening).length > 0 ||
        repeating.length > 0 ||
        threads.some(({ isKeptOpen }) => isKeptOpen),
      isLeftOpen: asking.length > 0 || threads.some(({ state }) => state === "failed"),
      isUnused: isUnused(project, { threads: countIn(entry), inside }),
      ...waitsIn(said),
      // One that is old and not at hand may be open.
      outcomes: leadOf(entry) === undefined ? [...outcomes, ...doneByThreads(project.id, goingIn(entry))] : outcomes,
    },
    now,
  );
}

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

/** Those that are settled if these are all that plugins say, wherever their rows still are. */
function settledBy(known: Configured, outcomes: Configured["outcomes"], now: number): ReadonlySet<Project.ProjectId> {
  const alone = { ...known, outcomes, places: undefined };
  const settled = new Set<Project.ProjectId>();
  // It is asked of each, also of those inside of one that is apart.
  grown(alone, now, (one) => {
    const place = apartIn(one, known, now);
    if (one.isSettled && place !== "snoozed") {
      settled.add(one.project.id);
    }
    return place !== undefined;
  });
  return settled;
}

/** All projects, each under what it is inside of but those that `apart` takes. */
function grown(given: Configured, now: number, apart: (one: Branch) => boolean): Trees {
  const known = { ...given, outcomes: countingOf(given.outcomes, (alone) => settledBy(given, alone, now)) };
  const all = byId(known.projects);
  const inside = Map.groupBy(entriesOf(known, now), ({ project: { parentId } }) =>
    parentId === null || all.has(parentId) ? parentId : null,
  );
  const branch = (entry: Entry): Branch => {
    const { open, done } = grow(entry.project.id);
    const { id, snoozedUntil } = entry.project;
    const own = markOf(entry, now);
    const said = settingsFor(known, entry.project);
    const ofThreads = settlingOfThreads(goingIn(entry), { ...waitsIn(said), outcomes: entry.ofThreads }, now);
    const settling = settlingIn(
      { ...entry, threads: entry.threads.filter((one) => reasonOf(ofThreads.get(one.id)) === undefined) },
      own,
      said,
      inside.get(id)?.length ?? 0,
      now,
    );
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
    const ends = Object.fromEntries(
      [...entry.threads, ...entry.settled].flatMap((thread) => {
        const of = ofThreads.get(thread.id);
        const held = () => threadHeldBy(entry, thread);
        return of === undefined && known.places?.[thread.id] === undefined
          ? []
          : [
              [
                thread.id,
                endAt(reasonOf(of), () => (end.isSettled ? undefined : endingOf(of, held)), known.places, thread.id),
              ] as const,
            ];
      }),
    );
    const isDone = (thread: Thread.Thread) => ends[thread.id]?.isSettled === true;
    const shown = end.isSettled ? inPeace(entry) : entry;
    const mine = end.isSettled ? markOf(shown, now) : own;
    return {
      ...shown,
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
      if (!apart(one)) {
        (isAway(one, known) ? done : open).push(one);
      }
    }
    return { open: lowLast(open, ({ isLow }) => isLow), done };
  };
  return grow(null);
}

/** All projects as they are within each other, those that are done apart. */
export const treesOf = (known: Configured, now: number): Trees => grown(known, now, () => false);

/** One project of all, with its threads and what is inside of it; nothing for one that is gone. */
export function branchOf(known: Configured, id: Project.ProjectId, now: number): Branch | undefined {
  const { open, done } = treesOf(known, now);
  return everyBranch([...open, ...done]).find(({ project }) => project.id === id);
}

/** Whether a thread is the only one that its project has, which then stands for it: what is done to it is done to that. */
export const isAlone = (branch: Branch): boolean => countIn(branch) <= 1;
/** How a thread is, by what is known of its project. */
export const endOf = (branch: Branch, { id, closedAt }: Pick<Thread.Thread, "id" | "closedAt">): End | undefined =>
  isAlone(branch) && closedAt === null ? branch : branch.ends[id];

/** The sidebar's list. A project is in one place of it: under its parent, unless it is pinned or snoozed. */
export function sectionsOf(known: Configured, now: number): Sections {
  const pinned: Branch[] = [];
  const snoozed: Branch[] = [];
  const { open, done } = grown(known, now, (one) => {
    const place = apartIn(one, known, now);
    if (place !== undefined) {
      (place === "pinned" ? pinned : snoozed).push(one);
    }
    return place !== undefined;
  });
  return {
    pinned: pinned.toSorted((one, other) => (one.project.pin ?? 0) - (other.project.pin ?? 0)),
    active: open,
    snoozed: snoozed.toSorted((one, other) => (one.project.snoozedUntil ?? 0) - (other.project.snoozedUntil ?? 0)),
    settled: done.toSorted((one, other) => other.updatedAt - one.updatedAt),
  };
}

/** Whether a thread is left in peace, as the server has it in `PutAway`. */
export function putAwayBy(known: Configured, id: Thread.ThreadId, now: number): Thread.PutAwayBy | undefined {
  const thread = known.threads.find((one) => one.id === id);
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
  running: 3,
  awaits: 3,
  asks: 4,
  hasFailed: 5,
};
const AT_REST = 6;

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

export function helpersOf(standing: Standing, { id }: Pick<Thread.Thread, "id">): Helpers {
  const all = standing.subagents
    .filter(({ parent }) => parent?.threadId === id)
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

/** Those that are of interest also where nobody looks at their project: they work, or need the person. */
export const goingOn = ({ busy }: Helpers): Helpers => ({
  busy: busy
    .filter(({ press }) => press !== "failed")
    .map((helper): Helper => {
      const below = goingOn(helper);
      return { thread: helper.thread, press: helper.press, busy: below.busy, atRest: below.atRest };
    }),
  atRest: [],
});

/** Whether a thread is this one, or below it. */
export const hasThread = ({ thread, busy, atRest }: Helper, id: string | undefined): boolean =>
  thread.id === id || [...busy, ...atRest].some((helper) => hasThread(helper, id));

/** More that are done stand in one line. */
const MOST_AT_REST = 3;
/** The rows of subagents: those that are there, and those that stand in one line. The one that is open is there. */
export const rowsOfHelpers = ({ busy, atRest }: Helpers, threadId: string | undefined) =>
  atRest.length <= MOST_AT_REST
    ? { shown: [...busy, ...atRest], folded: [], ofFolded: [] }
    : { shown: busy, folded: atRest, ofFolded: atRest.filter((helper) => hasThread(helper, threadId)) };

/** Which projects somebody has folded, or unfolded, against how they are at first. */
export type Folds = Readonly<Record<string, boolean>>;
/** From this level on, what is inside is folded at first. */
const FOLDED_FROM = 3;
const isUnfolded = (folds: Folds, { id }: Pick<Project.Project, "id">, level: number): boolean =>
  folds[id] ?? level < FOLDED_FROM;

/** Whether there is something under its row. One thread is what its row leads to, and those that are settled are on its page. */
const hasInside = ({ children, done, threads }: Branch): boolean =>
  children.length + done.length > 0 || threads.length > 1;

/** What the address says of where the person is. */
export interface Whereabouts {
  readonly projectId?: string | undefined;
  readonly threadId?: string | undefined;
}

/** What nobody has to look at now. */
const QUIET: ReadonlySet<Mark> = new Set(["asks", "running", "awaits", "hasFailed"]);
export const presses = (mark: Mark | undefined): boolean => mark !== undefined && !QUIET.has(mark);

/** What all in these wait for. */
export const awaitedIn = (all: ReadonlyArray<Branch>): ReadonlyArray<WaitsFor> => everyBranch(all).flatMap(awaitedOf);

interface RowAsked {
  readonly folds: Folds;
  readonly level: number;
  readonly at: Whereabouts;
}

/** The row of a project in the sidebar, which tells of its thread if that is the only one, and of all that is folded. */
export function rowOf(branch: Branch, { folds, level, at }: RowAsked) {
  const { project, threads, children, own } = branch;
  const isFoldable = hasInside(branch);
  const isOpen = isFoldable && isUnfolded(folds, project, level);
  const isFolded = isFoldable && !isOpen;
  const isHere = at.projectId === project.id || membersOf(branch).some(({ id }) => id === at.threadId);
  const open = leadOf(branch);
  const only = threads.length === 1 ? threads[0] : undefined;
  // As a single thread is told of, which may be read once it has ended.
  const itself = own !== "needsYou" && only?.state === "running" ? "running" : own;
  const told = isFolded ? pressing([itself, ...children.map(({ mark }) => mark)]) : itself;
  // The one that is open is being looked at.
  const isLookedAt = isHere && !isFolded && (told === "unread" || told === "failed");
  const helpers = (thread: Thread.Thread): Helpers =>
    // Subagents that are done are of interest only where their thread is.
    isHere ? helpersOf(branch, thread) : goingOn(helpersOf(branch, thread));
  const ofOnly = only === undefined ? undefined : helpers(only);
  return {
    isFoldable,
    isOpen,
    isHere,
    /** Whether what is under the row is in sight. */
    isBelow: isFoldable ? isOpen : ofOnly !== undefined && ofOnly.busy.length + ofOnly.atRest.length > 0,
    /** Whether the person is there, though the link of the row leads elsewhere, and no row below says it. */
    isCurrent: isHere && (!isOpen || threads.length < 2) && at.threadId !== open,
    mark: !isLookedAt ? told : told === "failed" ? "hasFailed" : undefined,
    awaited: isFolded ? awaitedIn([branch]) : awaitedOf(branch),
    /** The thread that the row leads to. */
    open,
    /** The thread that the row tells of, as there is no other. */
    only,
    ofOnly,
    helpers,
  };
}

/** Those that somebody has written in, also if all of that is settled, from the top of the sidebar to its end, without those in folded ones. */
export function inOrder({ pinned, active }: Pick<Sections, "pinned" | "active">, folds: Folds): ReadonlyArray<Branch> {
  const walk = (all: ReadonlyArray<Branch>, level: number): ReadonlyArray<Branch> =>
    all.flatMap((one) => [
      ...(isEmpty(one) ? [] : [one]),
      ...(isUnfolded(folds, one.project, level) ? walk(one.children, level + 1) : []),
    ]);
  return [...walk(pinned, 1), ...walk(active, 1)];
}

/** All in these with what is inside of them. */
export const everyBranch = (all: ReadonlyArray<Branch>): ReadonlyArray<Branch> =>
  all.flatMap((one) => [one, ...everyBranch(one.children), ...everyBranch(one.done)]);

/** All that somebody is done with: at the top, and within others. */
export const settledIn = ({ pinned, active, snoozed, settled }: Sections): ReadonlyArray<Branch> =>
  everyBranch([...pinned, ...active, ...snoozed, ...settled]).filter(({ isSettled }) => isSettled);

/** The one before or after another. Who is in none of them comes to the first. */
export function beside(entries: ReadonlyArray<Branch>, current: Branch | undefined, step: 1 | -1): Branch | undefined {
  const at = entries.findIndex(({ project }) => project.id === current?.project.id);
  return at === -1 ? entries[0] : entries[at + step];
}
