import type { BranchId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import * as Equal from "effect/Equal";
import * as Struct from "effect/Struct";

/** Positions of which nothing is here: those after the first one, up to the other and with it. */
export interface Gap {
  readonly after: number;
  readonly upTo: number;
}

/** A turn, or a part of a very long one where what is between is not here: then there are several of the same turn. */
export interface LoadedTurn extends Thread.Turn {
  /** Set on a part that has not its end. */
  readonly goesOn?: true;
}

/**
 * What the app has of a thread: its end, and around other places where somebody was, with gaps between them.
 * `docs/internals/history.md` says how the server tells it.
 */
export interface ThreadView {
  readonly branchId: BranchId | undefined;
  /** The first ones first. What is after the last one is all here. */
  readonly gaps: ReadonlyArray<Gap>;
  /** Oldest first. After a gap the beginning of one may be missing. */
  readonly turns: ReadonlyArray<LoadedTurn>;
  /** What calls came to that are here, where it may stand in a gap: reports and outcomes. */
  readonly later: ReadonlyArray<Thread.ItemHead>;
  readonly live: Thread.Live;
  readonly state: Thread.ThreadState;
  /** What the server has for its agent that it has not taken. One that it has just taken may be in the turns too. */
  readonly waiting: ReadonlyArray<Thread.WaitingMessage>;
  /** Set where the server is away, and it was not read on this device before. */
  readonly isMissed?: true;
  /** Set where it is as this device had it, and the server has not said yet how it is now. */
  readonly isKept?: true;
}

export const EMPTY: ThreadView = {
  branchId: undefined,
  gaps: [{ after: 0, upTo: Infinity }],
  turns: [],
  later: [],
  live: { partial: null, tools: [] },
  state: "idle",
  waiting: [],
};

const endOf = ({ items }: Thread.Turn) => items.at(-1)?.position ?? 0;
const lastOf = (turns: ReadonlyArray<Thread.Turn>) => turns.at(-1)?.items.at(-1)?.position;

/** The gap that a position is in; nothing if it is here, or the thread has none like it. */
export const gapAt = ({ gaps }: Pick<ThreadView, "gaps">, position: number): Gap | undefined =>
  gaps.find(({ after, upTo }) => position > after && position <= upTo);

/** Whether the next item after a position is here, if there is one. */
export const isReadAfter = ({ gaps }: Pick<ThreadView, "gaps">, position: number): boolean =>
  !gaps.some(({ after, upTo }) => position >= after && position < upTo);

/** What was counted last, as a text: with another one, the thread has cost more, or has its context summed up. */
export function countedIn(turns: ReadonlyArray<Thread.Turn>): string {
  const last = turns.findLast(({ usage }) => Object.keys(usage).length > 0);
  const summary = turns.flatMap(({ items }) => items).findLast(({ content }) => content._tag === "Compaction");
  return JSON.stringify([last?.ordinal, last?.context, last?.usage, summary?.position]);
}

/** From where on to ask for what is new. */
export const cursorOf = ({ branchId, gaps, turns }: ThreadView): Thread.Cursor | null =>
  branchId === undefined ? null : { branchId, position: Math.max(lastOf(turns) ?? 0, gaps.at(-1)?.upTo ?? 0) };

/**
 * Turns one after another. Two parts of the same become one, which is as the later one says it is now, unless there is a
 * gap between them.
 */
function joined(turns: ReadonlyArray<LoadedTurn>, gaps: ReadonlyArray<Gap>): ReadonlyArray<LoadedTurn> {
  const all: Array<LoadedTurn> = [];
  for (const turn of turns) {
    const last = all.at(-1);
    if (last === undefined || last.first !== turn.first) {
      all.push(turn);
      continue;
    }
    const [next] = turn.items;
    const isApart = gaps.some(({ after }) => after >= endOf(last) && after < (next?.position ?? Infinity));
    if (isApart) {
      all[all.length - 1] = last.goesOn === true ? last : { ...last, goesOn: true };
      all.push(turn);
    } else {
      all[all.length - 1] = { ...turn, items: [...last.items, ...turn.items] };
    }
  }
  return all.filter(({ items }) => items.length > 0);
}

/** A thread without what is after a position. */
const upTo = (turns: ReadonlyArray<LoadedTurn>, position: number): ReadonlyArray<LoadedTurn> =>
  (lastOf(turns) ?? 0) <= position
    ? turns
    : turns
        .map((turn) =>
          (turn.items.at(-1)?.position ?? 0) <= position
            ? turn
            : Object.assign({}, turn, { items: turn.items.filter((item) => item.position <= position) }),
        )
        .filter(({ items }) => items.length > 0);

export const withoutRetry = (live: Thread.Live): Thread.Live =>
  live.retry === undefined ? live : Struct.omit(live, ["retry"]);

/** Without anything that was said in it, as before it was read. */
const emptied = (view: ThreadView): ThreadView => ({
  ...view,
  gaps: EMPTY.gaps,
  turns: EMPTY.turns,
  later: EMPTY.later,
});

export function advance(before: ThreadView, event: Thread.ThreadEvent): ThreadView {
  const view = event._tag === "Turns" && event.isAnew === true ? emptied(before) : before;
  switch (event._tag) {
    case "Turns": {
      const last = lastOf(view.turns) ?? 0;
      // What was being said is among them now, and would be shown twice until the next word of what is live. What was
      // sent as a connection broke off may come again, and ends nothing.
      const isNew = (tag: Thread.ItemContent["_tag"]) =>
        event.turns.some(({ items }) => items.some(({ position, content }) => position > last && content._tag === tag));
      const live = isNew("Assistant") ? { ...withoutRetry(view.live), partial: null } : view.live;
      const gaps = view.gaps.flatMap((gap) =>
        gap.after >= event.after ? [] : [gap.upTo > event.after ? { ...gap, upTo: event.after } : gap],
      );
      return {
        ...view,
        branchId: event.branchId,
        gaps:
          gaps.length === view.gaps.length && gaps.every((gap, index) => gap === view.gaps[index]) ? view.gaps : gaps,
        turns: joined([...upTo(view.turns, event.after), ...event.turns], gaps),
        later: view.later.some(({ position }) => position > event.after)
          ? view.later.filter(({ position }) => position <= event.after)
          : view.later,
        // The summary takes the place of what says that it is made.
        live: live.summingUpSince !== undefined && isNew("Compaction") ? Struct.omit(live, ["summingUpSince"]) : live,
      };
    }
    case "Live":
      return { ...view, live: event.live };
    case "State": {
      const { isKept: _isKept, ...now } = view;
      const { state, waiting = EMPTY.waiting } = event;
      const live = state === "running" ? view.live : withoutRetry(view.live);
      return { ...now, state, live, waiting: Equal.equals(view.waiting, waiting) ? view.waiting : waiting };
    }
  }
}

/** With these heads in the place of those that came in brief. */
export function withHeads(view: ThreadView, heads: ReadonlyArray<Thread.ItemHead>): ThreadView {
  const whole = new Map(heads.map((head) => [head.position, head]));
  const isOf = ({ position, isBrief }: Thread.ItemHead) => isBrief === true && whole.has(position);
  return {
    ...view,
    turns: view.turns.map((turn) =>
      turn.items.some(isOf)
        ? Object.assign({}, turn, {
            items: turn.items.map((item) => (isOf(item) ? (whole.get(item.position) ?? item) : item)),
          })
        : turn,
    ),
  };
}

const isWithin = (from: number, to: number) => (item: Thread.ItemHead) => item.position > from && item.position <= to;

/**
 * With what the server says of a place in a gap. If that gap is another one by now, as the thread shows another branch
 * or somebody else has read there, the answer is of no use.
 */
export function withWindow(view: ThreadView, gap: Gap, window: Thread.Window): ThreadView {
  const index = view.gaps.indexOf(gap);
  if (index === -1) {
    return view;
  }
  const from = Math.max(window.after, gap.after);
  const to = Math.min(window.upTo ?? Infinity, gap.upTo);
  const gaps = view.gaps.toSpliced(
    index,
    1,
    ...(from > gap.after ? [{ after: gap.after, upTo: from }] : []),
    ...(to < gap.upTo ? [{ after: to, upTo: gap.upTo }] : []),
  );
  const found = window.turns.map((turn): LoadedTurn => ({ ...turn, items: turn.items.filter(isWithin(from, to)) }));
  const last = found.findLast(({ items }) => items.length > 0);
  const isCut = window.goesOn && to === window.upTo;
  const turns = last !== undefined && isCut ? found.with(found.indexOf(last), { ...last, goesOn: true }) : found;
  const behind = view.turns.findIndex((turn) => endOf(turn) > gap.after);
  const at = behind === -1 ? view.turns.length : behind;
  const known = new Set(view.later.map(({ position }) => position));
  return {
    ...view,
    gaps,
    turns: joined([...view.turns.slice(0, at), ...turns, ...view.turns.slice(at)], gaps),
    later: [...view.later, ...window.later.filter(({ position }) => !known.has(position))].toSorted(
      (one, other) => one.position - other.position,
    ),
  };
}

/** The end of a thread, without gaps: what is kept for when there is no connection. */
export function endOfView({ gaps, turns }: ThreadView): {
  readonly after: number;
  readonly turns: ReadonlyArray<Thread.Turn>;
} {
  const after = gaps.at(-1)?.upTo ?? 0;
  return { after, turns: turns.filter((turn) => endOf(turn) > after) };
}
