import { expect, it } from "vite-plus/test";

import { suggestionIn } from "./wording.ts";

it("takes one short line, with or without quotes around it", () => {
  expect(["run the tests", ' "run the tests"\n', "«запусти тести»", 'say "hello" to them'].map(suggestionIn)).toEqual([
    "run the tests",
    "run the tests",
    "запусти тести",
    'say "hello" to them',
  ]);
});

it("takes nothing where there is none, or where the model has answered with something else", () => {
  expect(["-", " ", '"-"', "First this.\nThen that.", "word ".repeat(40)].map(suggestionIn)).toEqual(
    Array.from({ length: 5 }, () => undefined),
  );
});
