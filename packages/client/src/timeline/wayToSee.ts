import type * as Thread from "@loft/domain/Thread";
import type { ThreadLook, ThreadView, ViewKey } from "@loft/domain/ThreadView";

import type { QuietTurn } from "#/timeline/quiet.ts";
import { timelineRows, turnsApart } from "#/timeline/makeTimeline.ts";
import type { Row, TimelineInput } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";
import { changedKeys, idsAbout, isAmong } from "#/timeline/rowsAbout.ts";
import { scenesOf, tryAs, without } from "#/timeline/scenes.ts";
import type { Open, Tried } from "#/timeline/scenes.ts";

// Most of what a view is about is behind the line of a turn. So before it changes, a turn is found in which a person sees
// how it is without what they have chosen and then how it is with it, and how far that has to be open for it.

export interface Way extends Open, Moves {
  /** The turn, by its first position. */
  readonly turn: number;
  /** The turn and step to show as active, only for the preview. */
  readonly now: ThreadLook["now"];
  /** What of the thread the change is about, as far as it is seen. */
  readonly ids: ReadonlySet<string>;
  /** What becomes of that once the turn is not shown any more as if it went on; nothing where it stays as it is. */
  readonly rest?: Moves;
}

/** With more at once, as by a look, all of it is as that has it, and nothing is opened for one of them. */
const MOST_APART = 3;
/** So many lines of several steps are opened, the last ones that have some of it. */
const MOST_OPENED = 3;

type Rows = ReadonlyArray<Row | QuietTurn>;
/** What a person tells apart in a row, by their IDs, each with how it is there. */
function partsOf(row: Row | QuietTurn): ReadonlyArray<readonly [id: string, how: string]> {
  switch (row.kind) {
    case "quiet":
      return [];
    case "turn-fold":
      return row.place === "hidden" ? [] : [[row.id, `${row.place} ${row.label}`]];
    case "working":
      return row.place === "hidden" ? [] : [[row.id, row.place]];
    case "work":
      return [[row.id, row.isOpen === true ? "open" : "shut"]];
    case "work-toggle":
      return [[row.id, row.summary]];
    case "work-live":
      return [[row.id, `${row.work.id} ${row.steps} ${row.thought?.id}`]];
    case "work-group":
      return row.works.map(({ id }) => [id, "among others"]);
    case "subagents":
      return row.subagents.map(({ id }) => [id, ""]);
    case "assistant":
      return [
        [row.id, ""],
        ...(row.work === undefined ? [] : [[row.work.id, "hidden"] as const]),
        ...(row.spent === undefined ? [] : [[RowId.price(row.spent.first), ""] as const]),
      ];
    case "answered":
    case "cards":
    case "changed":
    case "error":
    case "files":
    case "gap":
    case "handover":
    case "interrupted":
    case "news":
    case "note":
    case "plugin":
    case "report":
    case "request":
    case "thinking":
    case "told":
    case "took":
    case "user":
    case "woken":
      return [[row.id, ""]];
  }
}
type Parts = ReadonlyMap<string, string>;
const partsIn = (rows: Rows): Parts => new Map(rows.flatMap(partsOf));
const areAlike = (some: Rows, others: Rows): boolean =>
  JSON.stringify(some.flatMap(partsOf)) === JSON.stringify(others.flatMap(partsOf));

/** Those of some that are not there in others, or are so in another way. */
const changedIn = (some: Parts, others: Parts) =>
  [...some].flatMap(([id, how]) => (others.get(id) === how ? [] : [id]));

/** The line of several steps that each of them is behind, or that is over them. */
export type Lines = ReadonlyMap<string, string>;
export const linesIn = (rows: Rows): Lines =>
  new Map(
    rows.flatMap((row) =>
      row.kind === "work-toggle" || (row.kind === "turn-fold" && row.compact && RowId.isGroup(row.opens))
        ? row.holds.map((step) => [step, row.id] as const)
        : [],
    ),
  );

/** Whether any of these is there in another way. */
const isAnyOf = (ids: ReadonlySet<string>, some: Rows, others: Rows): boolean => {
  const [before, after] = [partsIn(some), partsIn(others)];
  return [...ids].some((id) => before.get(id) !== after.get(id));
};

/** What a person sees go and come, by the IDs of rows and of what is in them. What only changes does both. */
export interface Moves {
  readonly goes: ReadonlySet<string>;
  readonly comes: ReadonlySet<string>;
  /** What is above that, and there before. */
  readonly beside: ReadonlySet<string>;
  /** Where steps come from that were one line, and where those go that are one then. */
  readonly outOf: Lines;
  readonly into: Lines;
}
/** Of all that is another one, that is meant which the change is about, if there is any. */
function movesIn(rowsBefore: Rows, rowsAfter: Rows, ids: ReadonlySet<string>): Moves {
  const [before, after] = [partsIn(rowsBefore), partsIn(rowsAfter)];
  const all = { goes: changedIn(before, after), comes: changedIn(after, before) };
  const own = { goes: all.goes.filter((id) => ids.has(id)), comes: all.comes.filter((id) => ids.has(id)) };
  const { goes, comes } = own.goes.length + own.comes.length > 0 ? own : all;
  const beside = new Set<string>();
  let last: string | undefined;
  for (const id of after.keys()) {
    if (!comes.includes(id)) {
      last = before.has(id) ? id : last;
    } else if (last !== undefined) {
      beside.add(last);
    }
  }
  return { goes: new Set(goes), comes: new Set(comes), beside, outOf: linesIn(rowsBefore), into: linesIn(rowsAfter) };
}

/** With the lines of several steps open that have something of the change, and those that these steps are in then. */
function withSteps({ open }: Tried, { before, after, rest = [] }: Seen, ids: ReadonlySet<string>): Open {
  const all = [before, after, rest].flat().filter((row) => row.kind === "work-toggle");
  const steps = new Set(
    all
      .filter((row) => row.holds.some((id) => ids.has(id)))
      .slice(-MOST_OPENED)
      .flatMap(({ holds }) => holds),
  );
  const opened = (rows: Rows) =>
    rows.flatMap((row) => (row.kind === "work-toggle" && row.holds.some((id) => steps.has(id)) ? [row.groupId] : []));
  return {
    before: new Set([...open.before, ...opened(before)]),
    after: new Set([...open.after, ...[before, after, rest].flatMap(opened)]),
  };
}

/** Those in sight as they are given, then the nearest to the first of them, and of two that are as near the later one. */
const byDistance = (turns: ReadonlyArray<Thread.Turn>, inSight: ReadonlyArray<number>) => {
  const from = turns.findLastIndex(({ first }) => first <= (inSight[0] ?? Infinity));
  const farOf = (turn: Thread.Turn, index: number) => {
    const place = inSight.indexOf(turn.first);
    return place === -1 ? inSight.length + Math.abs(index - from) * 2 + (index > from ? 0 : 1) : place;
  };
  return turns
    .map((turn, index) => ({ turn, far: farOf(turn, index) }))
    .toSorted((one, other) => one.far - other.far)
    .map(({ turn }) => turn);
};

/** Who sees some of the turn that goes on looks at that one, wherever it is. */
function seenFirst({ turns, running }: TimelineInput, inSight: ReadonlyArray<number>): ReadonlyArray<number> {
  const latest = turns.at(-1)?.first;
  return running && latest !== undefined && inSight.includes(latest)
    ? [latest, ...inSight.filter((one) => one !== latest)]
    : inSight;
}

/** The rows of a turn before a change, after it, and once it is not shown any more as if it went on. */
interface Seen {
  readonly now: ThreadLook["now"];
  readonly before: Rows;
  readonly after: Rows;
  readonly rest: Rows | undefined;
}
const idsOfLines = ({ before, after }: Seen): ReadonlyArray<string> =>
  [before, after].flatMap((rows) => [...linesIn(rows)].flat());

/**
 * Where a person sees what a change of the view does; nothing where there is none of it in what is loaded. `turnsSeen` are
 * those that they see now, by their first positions, first the one that they see most of: it is taken if it will do.
 * Without `mayFold` none is folded for it.
 */
export function wayToSee(
  input: TimelineInput,
  after: ThreadView,
  names: ReadonlySet<string>,
  turnsSeen: ReadonlyArray<number>,
  mayFold = true,
): Way | undefined {
  const inSight = seenFirst(input, turnsSeen);
  const { view: before } = input.look;
  const keys = changedKeys(before, after);
  const [key] = keys;
  if (key === undefined) {
    return undefined;
  }
  if (keys.length === 1 && key === "hasEvents") {
    return wayToEvents(input, after, names, inSight);
  }
  const apart = turnsApart(input);
  const looks = { before: { ...input.look, view: before }, after: { ...input.look, view: after } };
  const seenIn = ({ turn, open, isNow }: Tried): Seen => {
    const rowsOf = apart(turn);
    const active = isNow && (before[key] === "active" || after[key] === "active");
    const about = active ? idsAbout([turn], keys, before) : undefined;
    const steps =
      about === undefined
        ? []
        : rowsOf({ expanded: open.before, look: looks.before })
            .flatMap((row) =>
              row.kind === "work-toggle" ? row.holds : row.kind === "work" || row.kind === "assistant" ? [row.id] : [],
            )
            .filter((id) => about.has(id));
    // With just one step, the difference from “during the turn” is seen once the agent has gone on.
    const step = steps.length === 1 && (before[key] === "turn" || after[key] === "turn") ? undefined : steps.at(-1);
    const now = isNow ? { turn: turn.first, step } : undefined;
    return {
      now,
      before: rowsOf({ expanded: open.before, look: { ...looks.before, now } }),
      after: rowsOf({ expanded: open.after, look: { ...looks.after, now } }),
      rest: isNow ? rowsOf({ expanded: open.after, look: looks.after }) : undefined,
    };
  };

  if (keys.length > MOST_APART || keys.includes("folds")) {
    return wayForAll(input, keys, names, inSight, seenIn);
  }

  const isOfLines = keys.includes("isTogether");
  // Those that somebody has opened would look the same with it and without it.
  const open = isOfLines ? new Set([...names].filter((name) => !RowId.isGroup(name))) : names;

  const wayBy = (tried: Tried): Way | undefined => {
    const first = seenIn(tried);
    if (areAlike(first.before, first.after)) {
      return undefined;
    }
    const { turn } = tried;
    const about = idsAbout([turn], keys, before);
    const opened = isOfLines ? tried.open : withSteps(tried, first, about);
    const seen = seenIn({ ...tried, open: opened });
    const ids = isOfLines ? new Set(idsOfLines(seen)) : about;
    // Others that a person sees change by it too, as they are open.
    const others = input.turns
      .filter((one) => one !== turn && inSight.includes(one.first))
      .map((one) => ({ one, seen: seenIn({ turn: one, open: opened, isNow: false }) }))
      .filter((other) => !areAlike(other.seen.before, other.seen.after));
    return {
      ...opened,
      ...movesIn(seen.before, seen.after, ids),
      ...(seen.rest !== undefined && isAnyOf(ids, seen.after, seen.rest)
        ? { rest: movesIn(seen.after, seen.rest, ids) }
        : {}),
      turn: turn.first,
      now: seen.now,
      ids: new Set([
        ...ids,
        ...(isOfLines
          ? others.flatMap((other) => idsOfLines(other.seen))
          : // What is said of a turn as a whole is seen in all of them.
            idsAbout(key.includes(".") ? others.map(({ one }) => one) : input.turns, keys, before)),
      ]),
    };
  };
  const scenes = scenesOf(key, before, after);
  const about = input.turns.filter(
    (turn) => isOfLines || keys.includes("line") || idsAbout([turn], keys, before).size > 0,
  );

  // A line across quiet turns cannot be seen in any single turn.
  let across: { turns: Set<number>; ids: Set<string>; seen: Seen } | undefined;
  if (isOfLines && before.line === "hidden") {
    const rows = (look: ThreadLook) => timelineRows({ ...input, look, expanded: open });
    const seen = { before: rows(looks.before), after: rows(looks.after), now: undefined, rest: undefined };
    const ids = new Set(idsOfLines(seen));
    const turns = new Set(
      (before.isTogether ? seen.after : seen.before).flatMap((row) =>
        row.kind === "work" && row.compact && ids.has(row.id) ? [row.compact.first] : [],
      ),
    );
    across = { turns, ids, seen };
  }

  for (const turn of byDistance(about, inSight)) {
    if (across?.turns.has(turn.first)) {
      const { ids, seen } = across;
      return {
        before: open,
        after: open,
        ...movesIn(seen.before, seen.after, ids),
        turn: turn.first,
        now: undefined,
        ids,
      };
    }
    for (const scene of scenes) {
      const way = wayBy(tryAs(scene, turn, open, before, mayFold));
      if (way !== undefined) {
        return way;
      }
    }
  }

  return undefined;
}

/** All turns are as the view has them then, whatever somebody has opened or folded by hand. */
function wayForAll(
  { turns, look }: TimelineInput,
  keys: ReadonlyArray<ViewKey>,
  names: ReadonlySet<string>,
  inSight: ReadonlyArray<number>,
  seenIn: (tried: Tried) => Seen,
): Way | undefined {
  const plain = without(
    names,
    turns.flatMap(({ first }) => RowId.ofTurn(first)),
  );
  const isFolding = keys.length === 1;
  const ids = isFolding ? idsAbout(turns, keys, look.view) : new Set<string>();
  for (const turn of byDistance(turns, inSight)) {
    // By hand it may be already as it will be. So it is first as the view has it now.
    for (const open of isFolding ? [without(names, RowId.ofTurn(turn.first))] : [names, plain]) {
      const seen = seenIn({ turn, open: { before: open, after: plain }, isNow: false });
      if (!areAlike(seen.before, seen.after)) {
        // The line of the turn stays, and its work goes behind it or comes from there.
        const line = new Set([RowId.fold(turn.first)]);
        const held = isFolding ? { goes: line, comes: line } : {};
        const moves = movesIn(seen.before, seen.after, ids);
        return { before: open, after: plain, ...moves, ...held, turn: turn.first, now: undefined, ids };
      }
    }
  }
  return undefined;
}

/** What woke the agent stands between turns, so it is looked for in all rows. */
function wayToEvents(
  input: TimelineInput,
  after: ThreadView,
  names: ReadonlySet<string>,
  inSight: ReadonlyArray<number>,
): Way | undefined {
  const rowsBy = (view: ThreadView) => timelineRows({ ...input, expanded: names, look: { ...input.look, view } });
  const rows = [rowsBy(input.look.view), rowsBy(after)] as const;
  const ids = idsAbout(input.turns, ["hasEvents"], after);
  const moves = movesIn(...rows, ids);
  const moved = rows.flat().filter((row) => moves.goes.has(row.id) || moves.comes.has(row.id));
  const turn = byDistance(input.turns, inSight).find((one) => {
    const own = idsAbout([one], ["hasEvents"], after);
    return moved.some((row) => isAmong(row, own));
  });
  return turn && { ...moves, before: names, after: names, turn: turn.first, now: undefined, ids };
}
