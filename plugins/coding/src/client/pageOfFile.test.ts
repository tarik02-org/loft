import { expect, it } from "vite-plus/test";

import { pageOfFile } from "./pageOfFile.ts";

it("leads to a file as it is with a commit, whatever its name has in it", () => {
  const file = { repository: "acme/web/app", commit: "73a1f85", path: "docs/a #1 100%.md" };
  const account = { address: "https://git.acme.dev" };
  expect(pageOfFile(file, account, { files: "-/blob" })).toBe(
    "https://git.acme.dev/acme/web/app/-/blob/73a1f85/docs/a%20%231%20100%25.md",
  );
  expect(pageOfFile(file, account, {})).toBeUndefined();
  expect(pageOfFile(file, undefined, { files: "blob" })).toBeUndefined();
});
