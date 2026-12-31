import { expect, it } from "vite-plus/test";

import { printedText } from "./EnvironmentProvider.ts";

const printed = (options: Parameters<typeof printedText>[0]) => {
  const text = printedText(options);
  for (const piece of ["one ", "two ", "three"]) {
    text.take(new TextEncoder().encode(piece));
  }
  return text.whole();
};

it("keeps so much of what was printed, from either end, and says whether that is all", () => {
  expect(printed({})).toEqual({ text: "one two three", isCut: false });
  expect(printed({ most: 5 })).toEqual({ text: "one t", isCut: true });
  expect(printed({ most: 5, from: "end" })).toEqual({ text: "three", isCut: true });
  for (const from of ["start", "end"] as const) {
    expect(printed({ most: 0, from })).toEqual({ text: "", isCut: true });
  }
});
