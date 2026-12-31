import * as Option from "effect/Option";
import { expect, it } from "vite-plus/test";

import * as PercentCode from "./PercentCode.ts";

it.each([
  ["a/b c", "a%2Fb%20c", "a%2Fb%20c"],
  ["п?#%", "%D0%BF%3F%23%25", "%D0%BF%3F%23%25"],
  ["it's (1)!*", "it's%20(1)!*", "it%27s%20%281%29%21%2A"],
])("writes %s", (text, usual, strict) => {
  expect([PercentCode.encode(text), PercentCode.encodeStrict(text)]).toEqual([usual, strict]);
  expect([usual, strict].map(PercentCode.decode)).toEqual([Option.some(text), Option.some(text)]);
});

it("writes a sign in the place of half a character", () => {
  expect(PercentCode.encode("a\uD83D")).toBe("a%EF%BF%BD");
});

it.each(["100%", "%zz", "%D0"])("reads nothing from %s", (code) => {
  expect(PercentCode.decode(code)).toEqual(Option.none());
});
