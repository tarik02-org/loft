import { expect, it } from "vite-plus/test";

import { codePlaceOf } from "./codePlace.ts";

// Line 4 was changed, so those below are at the same number in both, and line 6 came.
const LINES = [
  { old: 3, new: 3, text: "[" },
  { old: 4, new: null, text: "summer" },
  { old: null, new: 4, text: "summer, longer" },
  { old: null, new: 5, text: "winter" },
  { old: 5, new: 6, text: "]" },
];
const AT = { commit: "abc", from: null };

const at = (side: "old" | "new", number: number) =>
  codePlaceOf({ path: "seasons.ts", first: { side, number }, last: { side, number }, lines: LINES }, AT).last;

it("says of a line whose code it is, and where an unchanged one was before", () => {
  expect(at("old", 4)).toEqual({ side: "old", number: 4, before: null });
  expect(at("new", 5)).toEqual({ side: "new", number: 5, before: null });
  expect(at("new", 6)).toEqual({ side: "new", number: 6, before: 5 });
  // Whoever has both codes beside each other may choose it in the old one.
  expect(at("old", 5)).toEqual({ side: "new", number: 6, before: 5 });
});

it("goes by the number alone for lines that are too many to be known", () => {
  const { first, last } = codePlaceOf(
    { path: "seasons.ts", first: { side: "new", number: 4 }, last: { side: "new", number: 900 }, lines: LINES },
    AT,
  );
  expect(first).toEqual({ side: "new", number: 4, before: null });
  expect(last).toEqual({ side: "new", number: 900, before: null });
});
