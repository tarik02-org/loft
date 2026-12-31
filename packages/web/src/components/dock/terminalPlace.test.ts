import { expect, it } from "vite-plus/test";

import { linesOf, placeAt, rowFor } from "#/components/dock/terminalPlace.ts";
import type { TerminalRows } from "#/components/dock/terminalPlace.ts";

/** As a terminal of so many columns has these lines, without the rows that it has forgotten. */
function printed(lines: ReadonlyArray<string>, { columns = 10, dropped = 0 } = {}): TerminalRows {
  const all = lines.flatMap((line) =>
    Array.from({ length: Math.max(1, Math.ceil(line.length / columns)) }, (_, part) => ({
      text: line.slice(part * columns, (part + 1) * columns),
      isMore: part > 0,
    })),
  );
  const rows = all.slice(dropped);
  return {
    count: rows.length,
    columns,
    dropped,
    continues: (row) => rows[row]?.isMore === true,
    textAt: (row) => rows[row]?.text ?? "",
  };
}
const numbered = (count: number, from = 0) => Array.from({ length: count }, (_, at) => `tide ${from + at}`);
/** What is at the top once it is all there again. */
const topAfter = (before: TerminalRows, top: number, after: TerminalRows) =>
  after.textAt(rowFor(after, placeAt(before, top)));

it("has each line whole, however many rows it takes", () => {
  const long = "https://tides.test/".padEnd(500, "x");
  expect(linesOf(printed(["one", long, "", "two"]))).toEqual(["one", long, "", "two"]);
});

it("comes back to the same line, also when more was printed", () => {
  const before = printed(numbered(50));
  expect(rowFor(before, placeAt(before, 20))).toBe(20);
  expect(topAfter(before, 20, printed(numbered(500)))).toBe("tide 20");
  expect(rowFor(before, placeAt(before, 0))).toBe(0);
});

it("finds the line where the first ones are gone, however many rows these had", () => {
  const lines = ["a line that is longer than the screen", ...numbered(50)];
  expect(topAfter(printed(lines), 30, printed(lines, { dropped: 12 }))).toBe("tide 26");
  // The server has cut off the beginning, of which the screen knows nothing.
  expect(topAfter(printed(numbered(50)), 30, printed(numbered(40, 10)))).toBe("tide 30");
});

it("shows the nearest one where the line itself is gone", () => {
  expect(topAfter(printed(numbered(50)), 5, printed(numbered(100), { dropped: 40 }))).toBe("tide 40");
  expect(topAfter(printed(numbered(50)), 45, printed(["cleared", "again"]))).toBe("again");
  expect(rowFor(printed([]), placeAt(printed(numbered(9)), 4))).toBe(0);
});

it("goes by the line in a screen of another width, and by what of it was above", () => {
  const long = "0123456789".repeat(5);
  const lines = [...numbered(5), long, ...numbered(5, 5)];
  const narrow = printed(lines);
  const wide = printed(lines, { columns: 25 });
  expect(topAfter(narrow, 11, wide)).toBe("tide 6");
  expect(rowFor(narrow, placeAt(narrow, 8))).toBe(8);
  expect(rowFor(wide, placeAt(narrow, 8))).toBe(6);
  expect(rowFor(printed(lines, { columns: 80 }), placeAt(narrow, 9))).toBe(5);
});

it("tells lines apart that say the same, and does not look for empty ones", () => {
  const same = ["ok", "one", "ok", "two", "ok", "three"];
  const place = placeAt(printed(same), 4);
  expect(rowFor(printed(["new", ...same]), place)).toBe(5);
  const empty = [...numbered(3), "", "", "", "", ...numbered(3, 3)];
  expect(rowFor(printed(empty), placeAt(printed(empty), 4))).toBe(4);
});
