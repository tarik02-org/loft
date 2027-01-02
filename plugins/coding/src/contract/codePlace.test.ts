import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { codePlaceOf } from "./codePlace.ts";
import { CodePlace } from "./Forge.ts";

// Line 4 was changed, so those below are at the same number in both, and line 6 came.
const LINES = [
  { old: 3, new: 3, text: "[" },
  { old: 4, new: null, text: "summer" },
  { old: null, new: 4, text: "summer, longer" },
  { old: null, new: 5, text: "winter" },
  { old: 5, new: 6, text: "]" },
];
const written = Schema.encodeSync(CodePlace);
const read = Schema.decodeUnknownSync(CodePlace);
const AT = { commit: "abc", from: null };

/** Where lines are. */
const linesAt = (place: Omit<Extract<Parameters<typeof codePlaceOf>[0], { readonly _tag: "Lines" }>, "_tag">) => {
  const found = codePlaceOf({ _tag: "Lines", ...place }, AT);
  return found._tag === "Lines" ? found : undefined;
};
const at = (side: "old" | "new", number: number) =>
  linesAt({ path: "seasons.ts", first: { side, number }, last: { side, number }, lines: LINES })?.last;

it("says of a line whose code it is, and where an unchanged one was before", () => {
  expect(at("old", 4)).toEqual({ side: "old", number: 4, before: null });
  expect(at("new", 5)).toEqual({ side: "new", number: 5, before: null });
  expect(at("new", 6)).toEqual({ side: "new", number: 6, before: 5 });
  // Whoever has both codes beside each other may choose it in the old one.
  expect(at("old", 5)).toEqual({ side: "new", number: 6, before: 5 });
});

it("goes by the number alone for lines that are too many to be known", () => {
  const found = linesAt({
    path: "seasons.ts",
    first: { side: "new", number: 4 },
    last: { side: "new", number: 900 },
    lines: LINES,
  });
  expect(found?.first).toEqual({ side: "new", number: 4, before: null });
  expect(found?.last).toEqual({ side: "new", number: 900, before: null });
});

it("is of a file as a whole without any line", () => {
  expect(codePlaceOf({ _tag: "File", path: "seasons.ts" }, AT)).toEqual({ _tag: "File", path: "seasons.ts", ...AT });
});

it("is a line 0 for a Loft that knows only lines, and a file again from one", () => {
  const file = codePlaceOf({ _tag: "File", path: "seasons.ts" }, AT);
  const line = { side: "new", number: 0, before: null };
  const sent = { path: "seasons.ts", ...AT, first: line, last: line };

  expect(written(file)).toEqual(sent);
  expect(read(sent)).toEqual(file);
});
