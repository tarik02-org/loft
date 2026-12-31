import { expect, it } from "vite-plus/test";

import { canWrap, whyOnlyShown } from "./editable.ts";

it.each([
  ["one\ntwo\n", undefined],
  ["one\r\ntwo\r\n", undefined],
  ["", undefined],
  ["one\r\ntwo\n", "This file has mixed line endings, so it can't be edited."],
  ["one\ntwo\u200B\n", "Line 2 has hidden characters, so this file can't be edited."],
  ["x".repeat(256 * 1024 + 1), "This file is too long to edit."],
])("says why a text is only shown", (text, why) => {
  expect(whyOnlyShown(text)).toBe(why);
});

it("wraps no line that is too long for it", () => {
  expect(canWrap(`${"x".repeat(20_000)}\n`)).toBe(true);
  expect(canWrap(`short\n${"x".repeat(20_001)}`)).toBe(false);
});
