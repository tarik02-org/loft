import { expect, it } from "vite-plus/test";

import * as Plural from "./Plural.ts";

it.each([
  [0, "0 files", "0 replies"],
  [1, "1 file", "1 reply"],
  [2, "2 files", "2 replies"],
])("counts %i", (number, files, replies) => {
  expect([Plural.count(number, "file"), Plural.count(number, "reply", "replies")]).toEqual([files, replies]);
});
