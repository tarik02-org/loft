import type { CallId } from "@loft/domain/CallId";
import type { ThreadLook } from "@loft/domain/ThreadView";
import type * as Thread from "@loft/domain/Thread";
import { replaceEqualDeep } from "@tanstack/react-query";
import * as Arr from "effect/Array";
import * as Equivalence from "effect/Equivalence";

import { callIn, shownTurn } from "#/timeline/entries.ts";
import { surroundings } from "#/timeline/surroundings.ts";
import type { Around } from "#/timeline/surroundings.ts";
import { withQuiet } from "#/timeline/quiet.ts";
import type { QuietTurn } from "#/timeline/quiet.ts";
import type { Row, TimelineInput } from "#/timeline/row.ts";
import { compactRows, turnRows, withoutAdjacentOutcomes } from "#/timeline/rows.ts";
import type { LoadedTurn } from "#/thread/threadView.ts";
import * as RowId from "#/timeline/rowId.ts";

/** What is live belongs to the last turn, while that goes on. */
const liveIn = (turn: Thread.Turn, isLatest: boolean, { running, live }: TimelineInput) =>
  isLatest && running && turn.state === "running" ? live : undefined;

/** Of several parts of a turn, those without its end are known by where they begin too. */
const keyOf = ({ first, items, goesOn }: LoadedTurn) =>
  goesOn === true ? `${first} from ${items[0]?.position}` : `${first}`;

/** The rows of one turn after another, by what is open and by a look that may be others than now. */
export function turnsApart(input: TimelineInput) {
  const around = surroundings(input);
  const callOf = callIn(input.turns);
  return (turn: LoadedTurn) => {
    const isLatest = turn === input.turns.at(-1);
    const shown = shownTurn(turn, around(turn), liveIn(turn, isLatest, input), callOf);
    return (view: Pick<TimelineInput, "expanded" | "look">) => turnRows(shown, isLatest, view, turn.goesOn);
  };
}

/** The rows of turns with the gaps between them. */
function withGaps(
  { gaps = [] }: Pick<TimelineInput, "gaps">,
  turns: ReadonlyArray<LoadedTurn>,
  rowsOf: (turn: LoadedTurn) => ReadonlyArray<Row | QuietTurn>,
): ReadonlyArray<Row | QuietTurn> {
  const rows: Array<Row | QuietTurn> = [];
  let index = 0;
  for (const turn of turns) {
    const [item] = turn.items;
    for (let gap = gaps[index]; gap !== undefined && gap.after < (item?.position ?? 0); gap = gaps[index]) {
      rows.push({ kind: "gap", id: RowId.gap(gap.after), gap });
      index += 1;
    }
    rows.push(...rowsOf(turn));
  }
  return rows;
}

/** The rows of some of the turns, as they are among the others, and of all where one of them stands together with others. */
export function timelineRows(input: TimelineInput, some: ReadonlyArray<Thread.Turn> = input.turns): ReadonlyArray<Row> {
  const apart = turnsApart(input);
  const rowsOfTurn = (turn: LoadedTurn) => apart(turn)(input);
  const rows = some === input.turns ? withGaps(input, some, rowsOfTurn) : some.flatMap(rowsOfTurn);
  // A quiet one is behind what stands in the turns before it.
  return some !== input.turns && rows.some((row) => row.kind === "quiet" || (row.kind === "work" && row.compact?.joins))
    ? timelineRows(input)
    : together(rows, input);
}

const isShared = (row: Row) => row.kind === "news" || (row.kind === "turn-fold" && row.compact);

function together(rows: ReadonlyArray<Row | QuietTurn>, { expanded, look }: TimelineInput) {
  return withoutAdjacentOutcomes(compactRows(withQuiet(rows, expanded, look.view.hasEvents), expanded));
}

const isEach = Arr.makeEquivalence(Equivalence.strictEqual<unknown>());

interface Drawn {
  readonly turn: Thread.Turn;
  readonly isLatest: boolean;
  readonly live: Thread.Live | undefined;
  readonly around: Around;
  readonly look: ThreadLook;
  /** What was asked whether it is open, and what the answer was. */
  readonly asked: ReadonlyMap<string, boolean>;
  /** Which calls of other turns it speaks of, as far as those are loaded. */
  readonly called: Map<CallId, Thread.ToolCall | undefined>;
  readonly rows: ReadonlyArray<Row | QuietTurn>;
}

interface History {
  readonly input: TimelineInput;
  readonly open: ReadonlySet<string>;
  readonly rows: ReadonlyArray<Row | QuietTurn>;
  readonly around: ReturnType<typeof surroundings>;
}

/** A live update belongs only to the last turn unless a call left running elsewhere has changed. */
function unchanged({ input: before, open }: History, input: TimelineInput) {
  const expanded = input.expanded;
  return (
    input.turns === before.turns &&
    input.gaps === before.gaps &&
    input.later === before.later &&
    input.models === before.models &&
    input.look === before.look &&
    isEach(input.ended ?? [], before.ended ?? []) &&
    isEach(input.children, before.children) &&
    isEach(input.requests, before.requests) &&
    isEach(input.waiting ?? [], before.waiting ?? []) &&
    isEach(input.waits ?? [], before.waits ?? []) &&
    isEach(
      input.live.tools.filter((tool) => tool.isLeft),
      before.live.tools.filter((tool) => tool.isLeft),
    ) &&
    expanded instanceof Set &&
    open.size === expanded.size &&
    [...open].every((name) => expanded.has(name))
  );
}

/**
 * As `timelineRows`, for one thread again and again: a turn in which nothing has changed is not gone through, and a row
 * in which nothing has changed is the same object.
 */
export function makeTimeline() {
  // A quiet turn may ask for the first time on a later draw.
  let open: TimelineInput["expanded"];
  let history: History | undefined;
  let drawn = new Map<string, Drawn>();
  /** Rows made across turns, anew each time. */
  let shared = new Map<string, Row>();
  return (input: TimelineInput): ReadonlyArray<Row> => {
    open = input.expanded;
    const latest = input.turns.at(-1);
    const same = history !== undefined && unchanged(history, input) ? history : undefined;
    const around = same?.around ?? surroundings(input);
    const callOf = callIn(input.turns);
    const next = same === undefined ? new Map<string, Drawn>() : drawn;

    for (const turn of same === undefined ? input.turns : input.turns.slice(-1)) {
      const isLatest = turn === input.turns.at(-1);
      const live = liveIn(turn, isLatest, input);
      const beside = around(turn);
      const key = keyOf(turn);
      const before = drawn.get(key);
      const isSame =
        before !== undefined &&
        before.turn === turn &&
        before.isLatest === isLatest &&
        before.live === live &&
        before.around.previous === beside.previous &&
        before.around.models === beside.models &&
        before.around.insteadOf === beside.insteadOf &&
        before.look === input.look &&
        isEach(before.around.children, beside.children) &&
        isEach(before.around.left, beside.left) &&
        isEach(
          before.around.ended.map(({ state }) => state),
          beside.ended.map(({ state }) => state),
        ) &&
        isEach(
          before.around.outcomes.map(({ content }) => content),
          beside.outcomes.map(({ content }) => content),
        ) &&
        isEach(
          before.around.reports.map(({ content }) => content),
          beside.reports.map(({ content }) => content),
        ) &&
        isEach(
          before.around.answering.map(({ answer }) => answer),
          beside.answering.map(({ answer }) => answer),
        ) &&
        isEach(before.around.told, beside.told) &&
        isEach(before.around.waits, beside.waits) &&
        isEach(before.around.waiting, beside.waiting) &&
        isEach(before.around.requests, beside.requests) &&
        [...before.asked].every(([name, was]) => input.expanded.has(name) === was) &&
        [...before.called].every(([id, was]) => callOf(id) === was);
      if (isSame) {
        next.set(key, before);
        continue;
      }
      const asked = new Map<string, boolean>();
      const expanded = {
        has: (name: string) => {
          const isOpen = open.has(name);
          asked.set(name, isOpen);
          return isOpen;
        },
      };
      const called: Drawn["called"] = new Map();
      const callHere = (id: CallId) => {
        const call = callOf(id);
        called.set(id, call);
        return call;
      };
      const known = new Map(before?.rows.flatMap((row) => (row.kind === "quiet" ? [] : [[row.id, row]])));
      const view = { expanded, look: input.look };
      const rows = turnRows(shownTurn(turn, beside, live, callHere), isLatest, view, turn.goesOn).map((row) =>
        row.kind === "quiet" ? row : replaceEqualDeep(known.get(row.id), row),
      );
      next.set(key, { turn, isLatest, live, around: beside, look: input.look, asked, called, rows });
    }

    drawn = next;
    const earlier =
      same?.rows ??
      withGaps(input, input.turns, (turn) => (turn === latest ? [] : (next.get(keyOf(turn))?.rows ?? [])));
    history =
      same ??
      (input.expanded instanceof Set
        ? { input, open: new Set<string>(input.expanded), rows: earlier, around }
        : undefined);

    const tail = latest === undefined ? [] : (next.get(keyOf(latest))?.rows ?? []);
    const rows = together([...earlier, ...tail], input).map((row) =>
      isShared(row) ? replaceEqualDeep(shared.get(row.id), row) : row,
    );
    shared = new Map(rows.flatMap((row) => (isShared(row) ? [[row.id, row]] : [])));
    return rows;
  };
}
