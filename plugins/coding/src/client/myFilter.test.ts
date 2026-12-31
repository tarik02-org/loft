import { expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { MyFilter } from "./myFilter.ts";

const read = Schema.decodeUnknownOption(MyFilter);

it("fills missing defaults and requires lists for account and repository", () => {
  const several = { account: ["ann"], repository: ["https://forge.example acme/app", "https://forge.example sea/web"] };
  expect(Option.getOrUndefined(read(several))).toEqual({
    ...several,
    words: "",
    more: [],
    order: "updated",
  });
  expect(Option.isNone(read({ account: "", repository: [] }))).toBe(true);
  expect(Option.isNone(read({ account: [], repository: "https://forge.example acme/app" }))).toBe(true);
});
