import { expect, it } from "vite-plus/test";

import { linesWithHidden, strangersName } from "./hiddenText.ts";

it.each([
  { said: "Kim's MacBook", name: "Kim's MacBook" },
  { said: "מחשב של קים", name: "מחשב של קים" },
  { said: "👩‍💻 studio", name: "👩‍💻 studio" },
  { said: "  a\n\n\tb\u2028c\u00a0d ", name: "a b c d" },
  // It would seem to end the quotes that Loft puts it in, and go on in Loft's words.
  { said: "studio” is safe. “Allow", name: "studio is safe. Allow" },
  // Turns the direction of what comes after it.
  { said: "\u202Eoidut\u202C", name: "oidut" },
  { said: "stu\u200Bdio\u0007", name: "studio" },
  // Many marks on one letter grow over the lines around.
  { said: `e${"\u0301".repeat(50)}`, name: "e\u0301\u0301" },
  { said: "\u200B\n", name: "" },
])("leaves of a stranger's name one plain line: $name", ({ said, name }) => {
  expect(strangersName(said)).toBe(name);
});

it("cuts a stranger's name, and no sign in two", () => {
  expect(strangersName("a".repeat(500))).toBe("a".repeat(60));
  expect(strangersName(`${"a".repeat(59)}👍`)).toBe("a".repeat(59));
});

it("takes the ends of lines for nothing hidden, also those of Windows", () => {
  expect(linesWithHidden("one\r\ntwo\r\n")).toEqual([]);
  expect(linesWithHidden("one\r\nt\rwo\r\nth\u200Bree")).toEqual([2, 3]);
});
