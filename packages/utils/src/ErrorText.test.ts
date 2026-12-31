import { expect, it } from "vite-plus/test";

import * as ErrorText from "./ErrorText.ts";

it.each([
  [new TypeError("no such thing"), "no such thing"],
  ["a text", "a text"],
  [undefined, "undefined"],
])("says of %s", (failure, text) => {
  expect(ErrorText.of(failure)).toBe(text);
});
