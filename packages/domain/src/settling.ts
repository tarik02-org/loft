import type { Project, ProjectId } from "./Project.ts";
import type { Outcome } from "./ProjectOutcome.ts";
import type { Resolved } from "./Settings.ts";
import type { ThreadId } from "./Thread.ts";

/** When no settings say. */
export const SETTLE_AFTER_DAYS = 7;
export const DAY = 86_400_000;
export const HOUR = 3_600_000;
/** The same for one whose work is done: so long nothing may have happened there. */
export const SETTLE_AFTER_HOURS = 1;

/** After how many hours without anything new a project settles whose work is done; nothing where it does not. */
export const hoursAfterDone = ({
  settleWhenDone,
  settleDoneAfterHours,
}: Pick<Resolved, "settleWhenDone" | "settleDoneAfterHours">): number | null =>
  settleWhenDone?.value === false ? null : (settleDoneAfterHours?.value ?? SETTLE_AFTER_HOURS);

interface Going {
  /** When something was said or done there last, in milliseconds since the epoch. */
  readonly lastWord: number;
  /** Whether something there works, waits, or is to be looked at. */
  readonly goesOn: boolean;
  /** Whether something there goes on only once a person has answered. */
  readonly needsPerson: boolean;
  /**
   * Whether an agent asks something that it goes on without, or the last turn failed. None of that is in the way of days:
   * then no old project would ever settle.
   */
  readonly isLeftOpen: boolean;
  /** Whether nothing was ever in it: such a one does not grow old. */
  readonly isUnused: boolean;
  /** After how many days it settles by itself; never with zero. */
  readonly days: number;
  /** After how many hours it settles once its work is done; never with nothing. */
  readonly hoursAfterDone: number | null;
  /** What plugins say of it. */
  readonly outcomes: ReadonlyArray<Outcome>;
}

/** Whether nothing was ever in a project since it was made: no thread, no other project, and nothing that a person wrote. */
export const isUnused = (
  { createdAt, touchedAt }: Pick<Project, "createdAt" | "touchedAt">,
  { threads, inside }: { readonly threads: number; readonly inside: number },
): boolean => threads + inside === 0 && touchedAt === createdAt;

/** Why a person is done with a project, or with a thread. */
export type SettledBy =
  | { readonly _tag: "Person" }
  | { readonly _tag: "Days" }
  | { readonly _tag: "Outcome"; readonly because: string };

/** How a project or a thread is that a person is done with, or whose work is. */
export type Settling =
  | { readonly _tag: "Settled"; readonly by: SettledBy }
  /** Nothing is in the way, and it settles at that time if nothing happens there. */
  | { readonly _tag: "Leaving"; readonly because: string; readonly at: number }
  /** `notYet` is what a plugin says that is in the way; nothing where that is only what goes on there. */
  | { readonly _tag: "Held"; readonly because: string; readonly notYet: string | undefined };

const usersOf = (one: Outcome) => (one._tag === "NotYet" ? (one.usedBy ?? []) : []);
/**
 * What counts of all that plugins say: what several projects keep together holds none of them while another one is open.
 * `settledBy` says which are settled by what it is given. It is asked without all of that, or each would wait for the others.
 */
export function countingOf(
  outcomes: ReadonlyArray<Outcome>,
  settledBy: (outcomes: ReadonlyArray<Outcome>) => ReadonlySet<ProjectId>,
): ReadonlyArray<Outcome> {
  const alone = outcomes.filter((one) => usersOf(one).length === 0);
  if (alone.length === outcomes.length) {
    return outcomes;
  }
  const settled = settledBy(alone);
  return outcomes.filter((one) => usersOf(one).every((id) => settled.has(id)));
}

/** The last thing that its work has come to. Nothing if a person has gone on there since. */
const doneBy = (
  { reopenedAt }: Pick<Project, "reopenedAt">,
  outcomes: ReadonlyArray<Outcome>,
): Extract<Outcome, { _tag: "Done" }> | undefined => {
  const last = outcomes
    .flatMap((one) => (one._tag === "Done" ? [one] : []))
    .toSorted((one, other) => one.at - other.at)
    .at(-1);
  return last === undefined || last.at <= (reopenedAt ?? 0) ? undefined : last;
};

/**
 * Whether a person is done with a project, whatever is inside of it, and why: they said so, its work is done and nothing
 * has happened for a while, or nothing has for so many days. One that is pinned, or settles only by hand, goes by the
 * first alone, and one that nothing was ever in does not grow old, nor one where something is planned. Nothing for one
 * whose work goes on, or that needs a person.
 */
export function settlingOf(
  project: Pick<Project, "settled" | "pin" | "snoozedUntil" | "reopenedAt" | "settlesOnlyByHand">,
  { lastWord, goesOn, needsPerson, isLeftOpen, isUnused: isNew, days, hoursAfterDone: hours, outcomes }: Going,
  now: number,
): Settling | undefined {
  if (project.settled === false) {
    return undefined;
  }
  if (project.settled === true && !needsPerson) {
    return { _tag: "Settled", by: { _tag: "Person" } };
  }
  if (project.pin !== null || project.settlesOnlyByHand) {
    return undefined;
  }
  const done = hours === null ? undefined : doneBy(project, outcomes);
  const notYet = outcomes.find(({ _tag }) => _tag === "NotYet")?.because;
  const isPlanned = outcomes.some((one) => one._tag === "NotYet" && one.isPlanned === true);
  const isHeld = goesOn || isLeftOpen || project.snoozedUntil !== null || notYet !== undefined;
  const at = Math.max(lastWord, done?.at ?? 0) + (hours ?? 0) * HOUR;
  // Without a wait no clock is asked, as that of a device may be behind.
  if (done !== undefined && !isHeld && (hours === 0 || now >= at)) {
    return { _tag: "Settled", by: { _tag: "Outcome", because: done.because } };
  }
  if (!goesOn && !isPlanned && !isNew && days > 0 && now - lastWord > days * DAY) {
    return { _tag: "Settled", by: { _tag: "Days" } };
  }
  return done === undefined
    ? undefined
    : isHeld
      ? { _tag: "Held", because: done.because, notYet }
      : { _tag: "Leaving", because: done.because, at };
}

/** What says of a thread whether a person is done with it. Times are in milliseconds since the epoch. */
export interface GoingThread {
  readonly id: ThreadId;
  /** The thread that has it as a subagent. */
  readonly parentId: ThreadId | null;
  /** When a person settled it. */
  readonly closedAt: number | null;
  /** When they last reopened it or wrote there. What its work had come to before does not settle it. */
  readonly reopenedAt: number | null;
  /** Whether it stays open until they write there, as they have said. */
  readonly isKeptOpen: boolean;
  readonly updatedAt: number;
  /** Whether it works, waits, or is to be looked at. */
  readonly goesOn: boolean;
  /** Whether it asks something, though its agent may go on without an answer. */
  readonly asks: boolean;
  readonly hasFailed: boolean;
}

/**
 * How those threads of one project are that a person is done with, or whose work is, by the same rules as projects. A
 * person may settle all of them, but of those that are open, the one that would go last goes only with its project, or that would lead nowhere.
 * `outcomes` are those of the project and of its threads.
 */
export function settlingOfThreads(
  threads: ReadonlyArray<GoingThread>,
  { days, hoursAfterDone: hours, outcomes }: Pick<Going, "days" | "hoursAfterDone" | "outcomes">,
  now: number,
): ReadonlyMap<ThreadId, Settling> {
  const below = Map.groupBy(threads, ({ parentId }) => parentId);
  const withSubagents = (thread: GoingThread): ReadonlyArray<GoingThread> => [
    thread,
    ...(below.get(thread.id) ?? []).flatMap(withSubagents),
  ];
  const all = (below.get(null) ?? []).map((thread) => {
    const { id, closedAt, reopenedAt, isKeptOpen, hasFailed } = thread;
    const family = withSubagents(thread);
    const lastWord = Math.max(...family.map(({ updatedAt }) => updatedAt));
    const own = outcomes.filter(({ threadId }) => threadId === id);
    const settling = settlingOf(
      {
        settled: closedAt !== null ? true : isKeptOpen ? false : null,
        reopenedAt,
        pin: null,
        snoozedUntil: null,
        settlesOnlyByHand: false,
      },
      {
        lastWord,
        goesOn: family.some(({ goesOn, asks }) => goesOn || asks),
        needsPerson: false,
        isLeftOpen: hasFailed,
        isUnused: false,
        days,
        hoursAfterDone: hours,
        outcomes: own,
      },
      now,
    );
    // As long as something holds it, nobody knows.
    const goesAt =
      settling === undefined || settling._tag === "Held"
        ? Infinity
        : settling._tag === "Settled" && settling.by._tag === "Days"
          ? lastWord + days * DAY
          : Math.max(lastWord, doneBy({ reopenedAt }, own)?.at ?? 0) + (hours ?? 0) * HOUR;
    return { id, isOpen: closedAt === null, lastWord, settling, goesAt };
  });
  const last = all
    .filter(({ isOpen }) => isOpen)
    .toSorted((one, other) => (one.goesAt === other.goesAt ? one.lastWord - other.lastWord : one.goesAt - other.goesAt))
    .at(-1);
  return new Map(
    all.flatMap(({ id, settling, goesAt }) =>
      settling === undefined || (id === last?.id && goesAt < Infinity) ? [] : [[id, settling]],
    ),
  );
}

/** What a project has come to once a person has settled each of its threads: it goes after the same wait. */
export function doneByThreads(projectId: ProjectId, threads: ReadonlyArray<GoingThread>): ReadonlyArray<Outcome> {
  const times = threads.flatMap(({ parentId, closedAt }) => (parentId === null ? [closedAt ?? Infinity] : []));
  const at = Math.max(...times);
  return times.length === 0 || at === Infinity ? [] : [{ _tag: "Done", projectId, at, because: "all threads settled" }];
}
