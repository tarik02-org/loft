import { expect, it } from "vite-plus/test";

import * as Listed from "./Listed.ts";

it.each([
  [[], "", ""],
  [["a key"], "a key", "a key"],
  [["a key", "a login"], "a key and a login", "a key or a login"],
  [["a key", "a login", "a token"], "a key, a login, and a token", "a key, a login, or a token"],
])("lists %j", (all, withAnd, withOr) => {
  expect([Listed.and(all), Listed.or(all)]).toEqual([withAnd, withOr]);
});
