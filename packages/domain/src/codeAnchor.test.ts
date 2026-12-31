import { expect, it } from "vite-plus/test";

import { codeAnchorFrom, fileToShow, viewAnchorOf } from "./codeAnchor.ts";
import type { CodeAnchor } from "./codeAnchor.ts";

const files = (...paths: ReadonlyArray<string>) => paths.map((path) => ({ path }));
const ALL = files("a", "b", "c", "d");
const at = (line: number | null, path = "b"): CodeAnchor | undefined =>
  codeAnchorFrom(
    line === null
      ? { type: "item", id: path, viewportOffset: -4 }
      : { type: "line", id: path, lineNumber: line, side: "additions", viewportOffset: -4 },
    ALL,
  );
const held = (line: number | null): CodeAnchor => {
  const anchor = at(line);
  if (anchor === undefined) {
    throw new Error("Nothing is held");
  }
  return anchor;
};
/** Lines 10 to 19 and 50 to 54 are shown. */
const HUNKS = [
  { additionStart: 10, additionCount: 10, deletionStart: 10, deletionCount: 4 },
  { additionStart: 50, additionCount: 5, deletionStart: 44, deletionCount: 0 },
];
const hunksOf = () => HUNKS;

it("goes back to the line of a file, or to the nearest that is shown", () => {
  const lineFor = (line: number) => viewAnchorOf(held(line), ALL, hunksOf);
  expect(lineFor(12)).toEqual({ type: "line", id: "b", lineNumber: 12, side: "additions", viewportOffset: -4 });
  expect(lineFor(25)).toMatchObject({ lineNumber: 19 });
  expect(lineFor(45)).toMatchObject({ lineNumber: 50 });
  expect(lineFor(900)).toMatchObject({ lineNumber: 54 });
  expect(viewAnchorOf(held(12), ALL, () => undefined)).toEqual({ type: "item", id: "b", viewportOffset: -4 });
  expect(viewAnchorOf(held(null), ALL, hunksOf)).toEqual({ type: "item", id: "b", viewportOffset: -4 });
});

it("goes to the next file when that one has no changes any more", () => {
  expect(viewAnchorOf(held(12), files("a", "d"), hunksOf)).toEqual({ type: "item", id: "d", viewportOffset: 0 });
  expect(fileToShow(held(12), files("a"))).toBe("a");
  expect(fileToShow(held(12), files("x", "y", "z"))).toBe("y");
  expect(viewAnchorOf(held(12), [], hunksOf)).toBeUndefined();
});

it("holds nothing at the top, where new files come", () => {
  expect(codeAnchorFrom({ type: "position", position: 0 }, ALL)).toBeUndefined();
});
