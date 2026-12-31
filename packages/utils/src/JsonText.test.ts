import { expect, it } from "vite-plus/test";

import * as JsonText from "./JsonText.ts";

it.each([
  [{ path: "a b", lines: [1, null] }, '{"path":"a b","lines":[1,null]}'],
  ['say "hi"', '"say \\"hi\\""'],
  [{ left: undefined, kept: true }, '{"kept":true}'],
])("writes %j", (value, text) => {
  expect(JsonText.of(value)).toBe(text);
});
