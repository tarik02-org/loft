import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { MyFilter } from "./myFilter.ts";

const read = Schema.decodeUnknownSync(MyFilter);

it("fills missing defaults and requires lists for account and repository", () => {
  const several = { account: ["ann"], repository: ["https://forge.example acme/app", "https://forge.example sea/web"] };
  expect(read(several)).toEqual({
    ...several,
    words: "",
    more: [],
    order: "updated",
  });
  expect(() => read({ account: "", repository: "https://forge.example acme/app" })).toThrow();
});
