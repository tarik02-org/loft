import * as Thread from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { advance, cursorOf, EMPTY, endOfView, gapAt, withWindow } from "#/thread/threadView.ts";
import type { ThreadView } from "#/thread/threadView.ts";
import { headOf, turnOf, says } from "#/testing/turns.ts";

const said = (position: number) => headOf({ position, createdAt: position, content: says(String(position)) });
/** A turn that begins at a position, with items at some. */
const turn = (first: number, positions: ReadonlyArray<number>, more: Partial<Thread.Turn> = {}) =>
  turnOf(positions.map(said), { first, ordinal: first, ...more });
const told = (after: number, turns: ReadonlyArray<Thread.Turn>, branchId = "a"): Thread.ThreadEvent => ({
  _tag: "Turns",
  branchId: Thread.BranchId.make(branchId),
  after,
  turns,
});
/** What the server says of a place, with nothing behind it that belongs to it. */
const window = (
  after: number,
  upTo: number | null,
  turns: ReadonlyArray<Thread.Turn>,
  goesOn = false,
): Thread.Window => ({
  after,
  upTo,
  turns,
  goesOn,
  later: [],
});
/** Reads something in the gap that a position is in. */
const read = (view: ThreadView, position: number, found: Thread.Window): ThreadView => {
  const gap = gapAt(view, position);
  if (gap === undefined) {
    throw new Error(`${position} is in no gap`);
  }
  return withWindow(view, gap, found);
};
const gapsOf = ({ gaps }: ThreadView) => gaps.map(({ after, upTo }) => [after, upTo]);
const shown = ({ turns }: ThreadView) =>
  turns.map(({ first, items }) => [first, items.map(({ position }) => position)]);

it("puts what is new and what is older around what there is, a turn in parts too", () => {
  const opened = advance(EMPTY, told(11, [turn(10, [12, 13], { state: "running", endedAt: null })]));
  expect(cursorOf(opened)).toEqual({ branchId: "a", position: 13 });
  const ended = advance(opened, told(13, [turn(10, [], { state: "done", endedAt: 14 })]));
  expect(shown(ended)).toEqual([[10, [12, 13]]]);
  expect(ended.turns[0]).toMatchObject({ state: "done", endedAt: 14 });
  const next = advance(ended, told(13, [turn(10, []), turn(20, [20, 21])]));
  // How the turn is comes with its end, not with the page of its beginning.
  const older = read(next, 11, window(0, 11, [turn(1, [1, 2]), turn(10, [10, 11], { state: "running" })], true));
  expect(shown(older)).toEqual([
    [1, [1, 2]],
    [10, [10, 11, 12, 13]],
    [20, [20, 21]],
  ]);
  expect(older.turns[1]?.state).toBe("done");
  expect(older.gaps).toEqual([]);
  // What did not change is not drawn again.
  expect(older.turns[2]).toBe(next.turns[1]);
});

it("drops what another branch does not show, also when that begins before all there is", () => {
  const view = advance(EMPTY, told(9, [turn(10, [10, 11]), turn(12, [12, 13])]));
  const edited = advance(view, told(11, [turn(10, [])], "b"));
  expect(shown(edited)).toEqual([[10, [10, 11]]]);
  expect(cursorOf(edited)).toEqual({ branchId: "b", position: 11 });

  const further = advance(view, told(4, [turn(3, []), turn(30, [30])], "b"));
  expect(shown(further)).toEqual([[30, [30]]]);
  expect(gapsOf(further)).toEqual([[0, 4]]);
  // A page of the branch before, asked for before this was known.
  const [gap = { after: 0, upTo: 0 }] = view.gaps;
  expect(withWindow(further, gap, window(0, 9, [turn(5, [5, 6])]))).toBe(further);
  expect(shown(read(further, 4, window(0, 4, [turn(3, [3, 4])])))).toEqual([
    [3, [3, 4]],
    [30, [30]],
  ]);
});

it("knows where a branch ends that shows nothing yet", () => {
  const view = advance(EMPTY, told(0, [turn(1, [1, 2])]));
  expect(cursorOf(advance(view, told(0, [], "b")))).toEqual({ branchId: "b", position: 0 });
});

it("shows an answer once when it is stored before the live one ends", () => {
  const speaking: ThreadView = { ...EMPTY, live: { partial: says("Hello"), tools: [] }, state: "running" };
  const stored = advance(speaking, told(0, [turn(1, [1])]));
  expect(stored.live.partial).toBeNull();
  // Sent again after a reconnect, it ends nothing that is said since.
  const next = advance(stored, { _tag: "Live", live: { partial: says("And"), tools: [] } });
  const again = advance(next, told(0, [turn(1, [1])]));
  expect(shown(again)).toEqual([[1, [1]]]);
  expect(again.live).toEqual(next.live);
});

/** Turns of two items, from the one that begins at a position to another. */
const pairs = (from: number, to: number) => {
  const all: Array<Thread.Turn> = [];
  for (let first = from; first <= to; first += 2) {
    all.push(turn(first, [first, first + 1]));
  }
  return all;
};
const firstsOf = ({ turns }: ThreadView) => turns.map(({ first }) => first);

it("ends what says that a summary is made with the summary, and with nothing else that comes meanwhile", () => {
  const opened = advance(EMPTY, told(0, [turn(1, [1])]));
  const summing = advance(opened, { _tag: "Live", live: { partial: null, tools: [], summingUpSince: 7 } });
  const meanwhile = advance(summing, told(1, [turn(1, [], { state: "done" })]));
  expect(meanwhile.live).toBe(summing.live);
  const content = { _tag: "Compaction", summary: "They said hi." } as const;
  const summary = turnOf([headOf({ position: 2, createdAt: 2, content })], { first: 1, ordinal: 1 });
  expect(advance(meanwhile, told(1, [summary])).live).toEqual({ partial: null, tools: [] });
});

it("has what is around a place with gaps on both sides, and closes them from any edge", () => {
  const opened = advance(EMPTY, told(98, pairs(99, 101)));
  const jumped = read(opened, 51, window(48, 54, pairs(49, 53)));
  expect(gapsOf(jumped)).toEqual([
    [0, 48],
    [54, 98],
  ]);
  expect(firstsOf(jumped)).toEqual([49, 51, 53, 99, 101]);
  expect(cursorOf(jumped)).toMatchObject({ position: 102 });

  // It says more than is missing: what is here stays, and is there once.
  const down = read(jumped, 55, window(54, null, pairs(55, 101)));
  expect(gapsOf(down)).toEqual([[0, 48]]);
  expect(firstsOf(down)).toEqual(pairs(49, 101).map(({ first }) => first));
  expect(down.turns.at(-1)).toBe(jumped.turns.at(-1));
  const up = read(down, 48, window(0, 48, pairs(1, 47)));
  expect(up.gaps).toEqual([]);
  expect(firstsOf(up)).toEqual(pairs(1, 101).map(({ first }) => first));
});

it("goes on with what is new at the end, wherever else somebody reads", () => {
  const jumped = read(advance(EMPTY, told(98, pairs(99, 101))), 51, window(48, 54, pairs(49, 53)));
  const next = advance(jumped, told(102, [turn(101, []), turn(103, [103])]));
  expect(next.gaps).toBe(jumped.gaps);
  expect(firstsOf(next)).toEqual([49, 51, 53, 99, 101, 103]);
  expect(endOfView(next)).toMatchObject({ after: 98, turns: [{ first: 99 }, { first: 101 }, { first: 103 }] });
  // Another branch goes on from within a gap, or from what is here.
  expect(gapsOf(advance(next, told(70, [turn(200, [200])], "b")))).toEqual([
    [0, 48],
    [54, 70],
  ]);
  const early = advance(next, told(50, [turn(200, [200])], "b"));
  expect(gapsOf(early)).toEqual([[0, 48]]);
  expect(firstsOf(early)).toEqual([49, 200]);
});

it("has a very long turn in parts, until what is between them is here", () => {
  const opened = advance(EMPTY, told(90, [turn(10, [91, 92])]));
  const jumped = read(opened, 40, window(38, 41, [turn(10, [39, 40, 41])], true));
  expect(jumped.turns).toMatchObject([{ first: 10, goesOn: true }, { first: 10 }]);
  expect(jumped.turns[1]?.goesOn).toBeUndefined();
  const more = read(jumped, 42, window(41, 60, [turn(10, [42, 60])], true));
  expect(shown(more)).toEqual([
    [10, [39, 40, 41, 42, 60]],
    [10, [91, 92]],
  ]);
  expect(more.turns[0]?.goesOn).toBe(true);
  const whole = read(more, 61, window(60, 90, [turn(10, [61, 90])], true));
  expect(shown(whole)).toEqual([[10, [39, 40, 41, 42, 60, 61, 90, 91, 92]]]);
  expect(whole.turns[0]?.goesOn).toBeUndefined();
});

it("does not carry a pending retry into another answer or run", () => {
  const retry = { id: "wait", until: 7000 };
  const view: ThreadView = { ...EMPTY, live: { partial: null, tools: [], retry }, state: "running" };

  expect(advance(view, told(0, [turn(1, [1])])).live.retry).toBeUndefined();
  expect(advance(view, { _tag: "State", state: "idle" }).live.retry).toBeUndefined();
});
