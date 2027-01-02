import { expect, it } from "vite-plus/test";

import type { PullFile } from "../src/contract/Forge.ts";
import { loadedOf } from "../src/web/pullFiles.ts";

it("tells a file without lines from one whose lines the host leaves out, and from one that is only renamed", () => {
  const on = (more: Partial<PullFile>) =>
    loadedOf([{ path: "a", from: null, kind: "Modified", added: 0, removed: 0, patch: null, ...more }], "aaa").get("a");

  expect(on({})).toMatchObject({ isBinary: true, remark: undefined });
  expect(on({ added: 9000 })).toMatchObject({ remark: "Too long to show" });
  expect(on({ added: 9000 })?.isBinary).not.toBe(true);
  expect(on({ kind: "Renamed", from: "b" })?.isBinary).not.toBe(true);
});
