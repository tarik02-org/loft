import { hydratePartialDiff, processFile } from "@pierre/diffs";
import type { ChangedFile } from "./Repository.ts";
import { expect, it } from "vite-plus/test";

import { loadedWith } from "./patch.ts";
import {
  areInOneHunk,
  firstUnfolded,
  linesNow,
  nearestIn,
  numberNow,
  rangeOf,
  selectedLines,
  stepped,
  linesIn,
  mayBeLeftOut,
} from "./commentedLines.ts";

const loadedFrom = loadedWith(processFile);

const FILE: ChangedFile = { path: "a.ts", from: null, kind: "Modified", added: null, removed: null };
const diffOf = (...hunks: ReadonlyArray<string>) =>
  loadedFrom(FILE, {
    text: ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", ...hunks, ""].join("\n"),
    isTooLong: false,
  }).diff;

const FIRST = [
  "@@ -1,6 +1,6 @@",
  " one",
  " two",
  "-old three",
  "-old four",
  "+new three",
  "+new four",
  " five",
  " six",
];
const diff = diffOf(...FIRST, "@@ -20,2 +20,3 @@", " twenty", "+more", " end");
const added = (start: number, end = start) => ({ start, side: "additions", end, endSide: "additions" }) as const;

it("takes the lines that are selected, from whichever end, with those around them in the same part", () => {
  const lines = selectedLines(diff, added(3, 4));
  expect(lines).toEqual({
    _tag: "Lines",
    first: { side: "new", number: 3 },
    last: { side: "new", number: 4 },
    lines: [
      { old: null, new: 3, text: "new three" },
      { old: null, new: 4, text: "new four" },
    ],
    count: 2,
    above: [
      { old: 2, new: 2, text: "two" },
      { old: 3, new: null, text: "old three" },
      { old: 4, new: null, text: "old four" },
    ],
    below: [
      { old: 5, new: 5, text: "five" },
      { old: 6, new: 6, text: "six" },
    ],
  });
  expect(selectedLines(diff, added(4, 3))).toEqual(lines);
});

it("knows a removed line from the new one with its number, and an unchanged one by either side", () => {
  const removed = selectedLines(diff, { start: 3, side: "deletions", end: 3, endSide: "deletions" });
  expect(removed?.lines).toEqual([{ old: 3, new: null, text: "old three" }]);
  expect(removed?.first).toEqual({ side: "old", number: 3 });
  // Over both sides: all that stands between them.
  const both = selectedLines(diff, { start: 4, side: "deletions", end: 3, endSide: "additions" });
  expect(both?.lines.map(({ text }) => text)).toEqual(["old four", "new three"]);
  expect(selectedLines(diff, { start: 5, side: "deletions", end: 5 })?.first).toEqual({ side: "new", number: 5 });
  // Not one that the diff leaves out.
  expect(selectedLines(diff, added(12))).toBeUndefined();
});

it("counts the lines after a place where only something was removed or added", () => {
  const removal = diffOf("@@ -3,2 +2,0 @@", "-c", "-d");
  expect(selectedLines(removal, { start: 4, side: "deletions", end: 4 })?.lines).toEqual([
    { old: 4, new: null, text: "d" },
  ]);
  expect(selectedLines(diffOf("@@ -2,0 +3,2 @@", "+c", "+d"), added(4))?.lines).toEqual([
    { old: null, new: 4, text: "d" },
  ]);
});

it("finds the same lines where they have moved to, also once they are not new any more", () => {
  const lines = selectedLines(diff, added(3, 4));
  const moved = diffOf("@@ -1,4 +1,7 @@", "+zero", " one", " two", "+new three", "+new four", " five", "+x");
  const committed = diffOf("@@ -1,5 +1,6 @@", " one", " two", " new three", " new four", " five", "+x");
  const other = diffOf("@@ -1,5 +1,5 @@", " one", " two", "+new three!", "-new three", " new four", " five");
  expect(lines && linesNow(moved, lines)).toMatchObject({ first: { number: 4 }, last: { number: 5 }, count: 2 });
  expect(lines && linesNow(committed, lines)).toMatchObject({ first: { side: "new", number: 3 } });
  expect(lines && linesNow(other, lines)).toBeUndefined();
  // What was removed is back, so it is not removed any more.
  const removed = selectedLines(diff, { start: 3, side: "deletions", end: 3 });
  const back = diffOf("@@ -1,4 +1,5 @@", " one", " two", " old three", " old four", "+x");
  expect(removed && linesNow(diff, removed)?.first).toEqual({ side: "old", number: 3 });
  expect(removed && linesNow(back, removed)).toBeUndefined();
});

it("stays at its own line where others are the same, and goes to the nearest of them if that is gone", () => {
  const same = diffOf("@@ -1,2 +1,7 @@", " a", "+}", "+b", "+}", "+c", "+}", " d");
  const middle = selectedLines(same, added(4));
  expect(middle && linesNow(same, middle)?.first.number).toBe(4);
  const later = diffOf("@@ -1,2 +1,8 @@", " a", "+}", "+b", "+x", "+}", "+c", "+c", "+}", " d");
  expect(middle && linesNow(later, middle)?.first.number).toBe(5);
});

it("sends only the first of very many lines, and says how many there are", () => {
  const many = Array.from({ length: 500 }, (_, index) => `+line ${index + 1}`);
  const long = diffOf("@@ -0,0 +1,500 @@", ...many);
  const lines = selectedLines(long, added(1, 500));
  expect(lines).toMatchObject({ count: 500, last: { side: "new", number: 500 } });
  expect(lines?.lines).toHaveLength(200);
  expect(lines && linesNow(long, lines)?.last.number).toBe(500);
  // Without the rest they are not the same lines any more, though all that is known of them is there.
  expect(lines && linesNow(diffOf("@@ -0,0 +1,300 @@", ...many.slice(0, 300)), lines)).toBeUndefined();
  const wide = diffOf("@@ -0,0 +1,30 @@", ...Array.from({ length: 30 }, () => `+${"a".repeat(50_000)}`));
  const text = selectedLines(wide, added(1, 30))?.lines.map((line) => line.text.length) ?? [];
  expect(text.reduce((sum, length) => sum + length, 0)).toBeLessThan(20_000);
  const one = selectedLines(wide, added(7));
  expect(one && linesNow(wide, one)?.first.number).toBe(7);
});

/** `diff` with the whole file, of which 18 lines were left out. */
const GAP = Array.from({ length: 13 }, (_, index) => `gap ${index + 7}`);
const sideOf = (...changed: ReadonlyArray<string>) => ["one", "two", ...changed, "five", "six", ...GAP].join("\n");
const whole = hydratePartialDiff("clone", diff, {
  oldFile: { name: "a.ts", contents: `${sideOf("old three", "old four")}\ntwenty\nend\nrest\n` },
  newFile: { name: "a.ts", contents: `${sideOf("new three", "new four")}\ntwenty\nmore\nend\nrest\n` },
});

it("takes lines that were left out once the whole file is there, and finds them again", () => {
  const lines = selectedLines(whole, added(12));
  expect(lines).toMatchObject({ lines: [{ old: 12, new: 12, text: "gap 12" }], count: 1 });
  expect(lines?.above.map(({ text }) => text)).toEqual(["gap 9", "gap 10", "gap 11"]);
  expect(selectedLines(whole, added(23))?.lines).toEqual([{ old: 22, new: 23, text: "rest" }]);
  expect(lines && linesNow(whole, lines)).toEqual(lines);
  expect(lines && linesNow(diff, lines)).toBeUndefined();
});

it("puts what is at a line there once it can be shown, and before at the nearest that is", () => {
  expect(nearestIn(diff, { number: 9, side: "additions" })).toBe(6);
  expect(nearestIn(whole, { number: 9, side: "additions" })).toBe(9);
  expect(nearestIn(whole, { number: 99, side: "deletions" })).toBe(22);
});

it("finds in the file as it is now where a line stood that was removed", () => {
  const removed = diffOf("@@ -8,3 +20,2 @@", " a", "-b", " c");
  const now = (side: "old" | "new", number: number) => numberNow(removed, { side, number });
  expect([now("new", 20), now("old", 9), now("old", 8)]).toEqual([20, 21, 20]);
  expect(numberNow(diffOf("@@ -1,2 +0,0 @@", "-a", "-b"), { side: "old", number: 2 })).toBe(2);
});

const text = (three: string) => ["{", "a", "}", "b", "c", "d", "e", three, "}", "f"].join("\n");
it("takes no other line for one that was left out only as both read the same, until the whole file is there", () => {
  const partial = diffOf("@@ -7,4 +7,4 @@", " e", "-one", "+two", " }", " f");
  const all = hydratePartialDiff("clone", partial, {
    oldFile: { name: "a.ts", contents: text("one") },
    newFile: { name: "a.ts", contents: text("two") },
  });
  const bracket = selectedLines(all, added(3));
  const near = selectedLines(all, added(9));
  expect(bracket && linesIn({ diff: partial, canBeWhole: true }, bracket)).toBeUndefined();
  expect(bracket && linesIn({ diff: all, canBeWhole: true }, bracket)?.first.number).toBe(3);
  expect(near && linesIn({ diff: partial, canBeWhole: true }, near)?.first.number).toBe(9);
  // One that was moved out of the changes by others that are there now.
  const pushed = diffOf("@@ -1,3 +1,4 @@", " {", "+x", " a", " }");
  expect(near && mayBeLeftOut(pushed, near)).toBe(true);
  const second = { side: "new", number: 3 } as const;
  const elsewhere = { first: second, last: second, lines: [{ old: 2, new: 3, text: "b" }], count: 1 };
  expect(mayBeLeftOut(pushed, elsewhere)).toBe(true);
});

const areIn = (from: number, to = from) => {
  const lines = selectedLines(whole, added(from, to));
  return lines && areInOneHunk(whole, lines);
};
it("knows which lines are among those that the changes came with", () => {
  expect([areIn(6), areIn(7), areIn(20), areIn(23), areIn(5, 6), areIn(5, 7), areIn(6, 20)]).toEqual([
    true,
    false,
    true,
    false,
    true,
    false,
    false,
  ]);
});

const at = (side: "old" | "new", number: number, path = "a.ts") => ({ path, line: { side, number } });

it("knows which line a press shows first, so that it can come up where the bar was", () => {
  const first = (of: typeof diff, index: number, isFromBelow: boolean, folded: readonly [number, number] = [7, 19]) =>
    firstUnfolded(of, index, { isFromBelow, count: 5 }, (line) => line >= folded[0] && line <= folded[1]);
  expect([first(diff, 1, false), first(diff, 1, true), first(diff, 2, false)]).toEqual([7, 15, 23]);
  expect([first(whole, 1, false, [10, 16]), first(whole, 1, true, [10, 16])]).toEqual([10, 12]);
  // Fewer are left than come with a press.
  expect(first(whole, 1, true, [10, 12])).toBe(10);
});

const isShown = (_path: string, { number }: { readonly number: number }) => number < 9 || number > 17;
it("goes with a key over lines that are folded, and through those that are not", () => {
  const files = [{ path: "a.ts", diff: whole }];
  expect(stepped(files, at("new", 8), 1, isShown)).toEqual(at("new", 18));
  expect(stepped(files, at("new", 18), -1, isShown)).toEqual(at("new", 8));
  expect(stepped(files, at("new", 6), 1, isShown)).toEqual(at("new", 7));
});

it("goes with a key from line to line as they stand, over the ends of parts and files", () => {
  const files = [
    { path: "a.ts", diff },
    { path: "b.ts", diff: diffOf("@@ -1 +1,2 @@", " b", "+c") },
  ];
  expect(stepped(files, undefined, 1)).toEqual(at("new", 1));
  expect(stepped(files, at("new", 2), 1)).toEqual(at("old", 3));
  expect(stepped(files, at("old", 4), 1)).toEqual(at("new", 3));
  expect(stepped(files, at("new", 6), 1)).toEqual(at("new", 20));
  expect(stepped(files, at("new", 22), 1)).toEqual(at("new", 1, "b.ts"));
  expect(stepped(files, at("new", 1), -1)).toEqual(at("new", 1));
  expect(stepped(files, at("new", 2, "b.ts"), 1)).toEqual(at("new", 2, "b.ts"));
});

it("gives the view the lines as it has them", () => {
  expect(rangeOf({ first: { side: "old", number: 4 }, last: { side: "new", number: 3 } })).toEqual({
    start: 4,
    side: "deletions",
    end: 3,
    endSide: "additions",
  });
});
