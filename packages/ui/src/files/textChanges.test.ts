import { expect, it } from "vite-plus/test";

import { textChanges } from "#/files/textChanges.ts";

const text = (...lines: ReadonlyArray<string>) => lines.join("\n");

it.each([
  ["above the change", 2, text("a", "b", "c", "d"), text("a", "b", "c", "new", "d"), 2],
  ["below lines that came", 4.5, text("a", "b", "c", "d"), text("new", "new", "a", "b", "c", "d"), 6.5],
  ["below lines that went", 4, text("a", "b", "c", "d"), text("a", "d"), 2],
  ["between two changes", 3, text("a", "b", "c", "d", "e"), text("new", "a", "b", "c", "d", "x"), 4],
  ["in what was changed", 2, text("a", "b", "c"), text("a", "x", "y", "c"), 2],
  ["in what is gone, at the end", 5, text("a", "b", "c", "d", "e"), text("a", "x"), 2],
])("finds a line again that is %s", (_where, line, before, after, found) => {
  expect(textChanges(before, after).lineAfter(line)).toBe(found);
});

it.each([
  ["a line in the middle", "a\nbad\nc\n", "a\nbed\nc\n", [[1, 0, 2, 0, "bed\n"]]],
  ["a line before all", "a\n", "\na\n", [[0, 0, 0, 0, "\n"]]],
  ["more at the end", "a\nb", "a\nb\nc", [[1, 0, 1, 1, "b\nc"]]],
  ["with other breaks", "a\r\nb\r\nc", "a\r\nc", [[1, 0, 2, 0, ""]]],
  ["all of it", "one", "", [[0, 0, 0, 3, ""]]],
  [
    "in two places",
    "a\nb\nc\nd\n",
    "x\nb\nc\ny\n",
    [
      [0, 0, 1, 0, "x\n"],
      [3, 0, 4, 0, "y\n"],
    ],
  ],
])("says what is another: %s", (_what, before, after, edits) => {
  expect(
    textChanges(before, after).edits.map(({ range: { start, end }, newText }) => [
      start.line,
      start.character,
      end.line,
      end.character,
      newText,
    ]),
  ).toEqual(edits);
});
