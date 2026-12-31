import { expect, it } from "vite-plus/test";

import { callName } from "./callName.ts";

it("calls a call by what its agent says that it is for, or else by what runs", () => {
  expect(callName("bash", { command: "pnpm test", description: "Run the tests" })).toBe("Run the tests");
  expect(callName("bash", { command: "pnpm test\n  --all" })).toBe("pnpm test --all");
  expect(callName("codemode", { code: "// Look at each page\nreturn 1;" })).toBe("Look at each page");
  expect(callName("codemode", { code: "return 1;" })).toBe("A script");
  expect(callName("tracker__close_issue", { issue: 3 })).toBe("tracker close issue");
  expect(callName("tracker__sync", null)).toBe("tracker sync");
});
