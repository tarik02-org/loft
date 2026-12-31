import { expect, it } from "vite-plus/test";

import * as FileSize from "./FileSize.ts";

it("says a size as people read it, with a digit more where there is little of it", () => {
  expect([0, 1, 1023, 1024, 1536, 10_240, 5 * 1024 ** 2, 3000 * 1024 ** 3].map(FileSize.say)).toEqual([
    "0 B",
    "1 B",
    "1023 B",
    "1.0 KB",
    "1.5 KB",
    "10 KB",
    "5.0 MB",
    "3000 GB",
  ]);
});
