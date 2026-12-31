import { describe, expect, it } from "@effect/vitest";

import { isTestPath } from "./TestPath.ts";

describe("what is a test", () => {
  it.each([
    "src/tides.test.ts",
    "src/table.page.test.tsx",
    "tides.spec.js",
    "tides/table_test.go",
    "tides/test_table.py",
    "tides/table_test.py",
    "spec/models/tide_spec.rb",
    "app/TideTest.java",
    "app/TideTests.kt",
    "Tides/TableTests.cs",
    "test/table.ts",
    "packages/tides/tests/made/harbor.json",
    "src/__tests__/table.js",
    "src/testdata/log.txt",
    "src/__snapshots__/table.js.snap",
    "table.snap",
  ])("is %s", (path) => {
    expect(isTestPath(path)).toBe(true);
  });
  it.each([
    "src/tides.ts",
    "src/latest.ts",
    "src/contest.go",
    "app/Latest.java",
    "src/testing/clock.ts",
    "tests",
    "docs/test.md",
    "src/test.ts",
    "src/protest/words.ts",
    "test_plan.md",
  ])("is not %s", (path) => {
    expect(isTestPath(path)).toBe(false);
  });
});
