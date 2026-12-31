import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { MyFilter } from "./myFilter.ts";

const read = Schema.decodeUnknownSync(MyFilter);

it("reads what was kept as one choice as a list of one, and no choice as an empty list", () => {
  expect(read({ account: "", repository: "https://forge.example acme/app" })).toEqual({
    account: [],
    repository: ["https://forge.example acme/app"],
    words: "",
    more: [],
    order: "updated",
  });
  const several = { account: ["ann"], repository: ["https://forge.example acme/app", "https://forge.example sea/web"] };
  expect(read(several)).toMatchObject(several);
});
