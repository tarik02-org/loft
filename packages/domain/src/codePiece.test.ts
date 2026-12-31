import { processFile } from "@pierre/diffs";
import { expect, it } from "vite-plus/test";

import { pieceWith } from "./codePiece.ts";
import { loadedWith } from "./patch.ts";
import type { ChangedFile } from "./Repository.ts";

const FILE: ChangedFile = { path: "a.ts", from: null, kind: "Modified", added: null, removed: null };
const PATCH = [
  "diff --git a/a.ts b/a.ts",
  "--- a/a.ts",
  "+++ b/a.ts",
  "@@ -1,6 +1,6 @@",
  " one",
  " two",
  " three",
  " four",
  "-five",
  "+cinq",
  " six",
  "",
].join("\n");
const pieceOf = pieceWith(loadedWith(processFile));
const said = (piece: ReturnType<typeof pieceOf>) => piece?.rows.map(({ text }) => text);

it("has the line that is meant at its end, and three above it", () => {
  const piece = pieceOf(FILE, PATCH, { side: "new", number: 5 });
  expect(said(piece)).toEqual(["three", "four", "five", "cinq"]);
  expect(piece?.lines.lines.map(({ text }) => text)).toEqual(["cinq"]);
  expect(said(pieceOf(FILE, PATCH, { side: "old", number: 5 }))).toEqual(["two", "three", "four", "five"]);
});

it("ends with the last line of the patch where the one that is meant is not in it", () => {
  expect(said(pieceOf(FILE, PATCH, { side: "new", number: 90 }))).toEqual(["four", "five", "cinq", "six"]);
  expect(pieceOf(FILE, "", undefined)).toBeUndefined();
});
