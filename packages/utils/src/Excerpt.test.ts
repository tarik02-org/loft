import { expect, it } from "vite-plus/test";

import * as Excerpt from "./Excerpt.ts";

// An emoji takes two places in a text.
it.each([
  ["a text that fits", "short", 5, "short"],
  ["one that is too long, with the mark counted", "shorter", 5, "shor…"],
  ["no space before the mark", "two words", 5, "two…"],
  ["a whole emoji", "ab👍cd", 5, "ab👍…"],
  ["no half of one", "ab👍cd", 4, "ab…"],
  ["what was broken before", "a\uD83Db", 5, "a\uFFFDb"],
])("begins with %s", (_what, text, longest, shown) => {
  expect(Excerpt.start(text, longest)).toBe(shown);
});

it.each([
  ["a text that fits", "short", 5, "short"],
  ["one that is too long, with the mark counted", "shorter", 5, "…rter"],
  ["no space after the mark", "two words", 7, "…words"],
  ["no half of an emoji", "ab👍cd", 4, "…cd"],
])("ends with %s", (_what, text, longest, shown) => {
  expect(Excerpt.end(text, longest)).toBe(shown);
});

it.each([
  ["abcdef", 3, "abc", "def"],
  ["abcdef", 6, "abcdef", "abcdef"],
  ["👍👍", 3, "👍", "👍"],
  ["abc", 0, "", ""],
])("clips %s to %i without a mark", (text, longest, first, last) => {
  expect([Excerpt.clip(text, longest), Excerpt.clipEnd(text, longest)]).toEqual([first, last]);
});

it.each([
  ["abcdef", 6, "abcdef"],
  ["abcdef", 4, "abcd… [2 more characters]"],
  ["abc👍", 4, "abc… [2 more characters]"],
])("says how much of %s is missing after %i", (text, longest, shown) => {
  expect(Excerpt.counted(text, longest)).toBe(shown);
});

it("puts a text on one line", () => {
  expect(Excerpt.line("  one\n\n two\tthree\u00A0four ")).toBe("one two three four");
});
