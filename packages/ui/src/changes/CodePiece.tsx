import type { CodeLine, DiffLine } from "@loft/domain/LineComment";
import { PatchDiff } from "@pierre/diffs/react";

import diffCss from "#/changes/diff.css?inline";
import { pieceWith } from "@loft/domain/codePiece";
import type { Piece } from "@loft/domain/codePiece";
import { loadedFrom } from "#/changes/patch.ts";
import { useMode } from "#/page/appearance.ts";
import { CODE_THEMES } from "#/text/codeTheme.ts";

export type { Piece };
export const pieceOf = pieceWith(loadedFrom);

const signOf = (row: DiffLine) => (row.old === null ? "+" : row.new === null ? "-" : " ");
const startOf = (rows: ReadonlyArray<DiffLine>, side: CodeLine["side"]) =>
  rows.map((row) => row[side]).find((number) => number !== null) ?? 0;
const countOf = (rows: ReadonlyArray<DiffLine>, side: CodeLine["side"]) =>
  rows.filter((row) => row[side] !== null).length;

/** A few lines of a diff with their numbers, without a heading. */
export const CodePiece = ({ path, rows }: { readonly path: string; readonly rows: Piece["rows"] }) => (
  <PatchDiff
    patch={[
      `--- a/${path}`,
      `+++ b/${path}`,
      `@@ -${startOf(rows, "old")},${countOf(rows, "old")} +${startOf(rows, "new")},${countOf(rows, "new")} @@`,
      ...rows.map((row) => `${signOf(row)}${row.text}`),
      "",
    ].join("\n")}
    options={{
      theme: CODE_THEMES,
      themeType: useMode(),
      diffStyle: "unified",
      lineDiffType: "none",
      disableFileHeader: true,
      hunkSeparators: "simple",
      overflow: "wrap",
      unsafeCSS: diffCss,
    }}
    className="block [--code-background:var(--background)]"
  />
);
