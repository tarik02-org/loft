import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, it } from "@effect/vitest";

import { ageLabel, auditCompat, extractCompatEntries, extractUnusedSince, formatAuditReport } from "./CompatAudit.ts";

const ROOT = new URL("../../..", import.meta.url).pathname;

it("extracts named, aliased, namespace, and explicitly generic compat(...) shims with line numbers", () => {
  const source = [
    'import { other } from "@loft/utils/Iso";',
    'import { compat as markCompat } from "@loft/utils/Compat";',
    'import * as Compat from "@loft/utils/Compat";',
    "",
    "// compat({ since: '2026-01-01', kind: 'store', description: 'ignored comment' }, x)",
    "type Decoder = (row: unknown) => unknown;",
    "const decoder = markCompat<Decoder>(",
    "  {",
    '    since: "0.1.0-nightly.20261225",',
    '    kind: "store",',
    '    description: "Accept legacy rows without _tag",',
    '    removeWhen: "After 0.2.0",',
    "  },",
    "  (row: unknown) => row,",
    ");",
    "",
    "const route = Compat.compat<() => null>(",
    "  {",
    "    since: '2026-12-30',",
    "    kind: 'router',",
    "    description: 'Legacy redirect path',",
    "  } as const,",
    "  () => null,",
    ");",
  ].join("\n");

  const { shims, warnings } = extractCompatEntries("packages/server/src/example/compat.ts", source);
  expect(warnings).toEqual([]);
  expect(shims).toEqual([
    {
      file: "packages/server/src/example/compat.ts",
      line: 7,
      since: "0.1.0-nightly.20261225",
      kind: "store",
      description: "Accept legacy rows without _tag",
      removeWhen: "After 0.2.0",
    },
    {
      file: "packages/server/src/example/compat.ts",
      line: 17,
      since: "2026-12-30",
      kind: "router",
      description: "Legacy redirect path",
    },
  ]);
});

it("ignores files that do not import @loft/utils/Compat and warns on dynamic metadata", () => {
  const unrelated = `const compat = (a: unknown, b: unknown) => b;\ncompat({ since: "2026-01-01", kind: "store", description: "nope" }, 1);`;
  expect(extractCompatEntries("other.ts", unrelated)).toEqual({ shims: [], warnings: [] });

  const dynamic = `import { compat } from "@loft/utils/Compat";\nconst meta = {};\ncompat(meta, 1);`;
  const result = extractCompatEntries("dynamic.ts", dynamic);
  expect(result.shims).toEqual([]);
  expect(result.warnings).toHaveLength(1);
  expect(result.warnings[0]?.line).toBe(3);
});

it("extracts UNUSED_SINCE entries, distinguishes empty vs missing/unparseable initializers, and computes ages", () => {
  const source = [
    "const UNUSED_SINCE: Readonly<Record<string, string>> = {",
    '  "public.old.col is gone": "0.1.0-nightly.20261231",',
    '  "public.old.other is gone": "0.2.0",',
    "};",
  ].join("\n");

  expect(extractUnusedSince(source)).toEqual({
    entries: [
      {
        file: "packages/server/test/addingMigrations.test.ts",
        line: 2,
        target: "public.old.col is gone",
        since: "0.1.0-nightly.20261231",
      },
      {
        file: "packages/server/test/addingMigrations.test.ts",
        line: 3,
        target: "public.old.other is gone",
        since: "0.2.0",
      },
    ],
    warnings: [],
  });

  expect(extractUnusedSince("const UNUSED_SINCE: Readonly<Record<string, string>> = {};")).toEqual({
    entries: [],
    warnings: [],
  });

  const missing = extractUnusedSince("const OTHER = {};");
  expect(missing.entries).toEqual([]);
  expect(missing.warnings).toHaveLength(1);
  expect(missing.warnings[0]?.message).toContain("UNUSED_SINCE");

  const unparseable = extractUnusedSince("const UNUSED_SINCE = loadFromElsewhere();");
  expect(unparseable.entries).toEqual([]);
  expect(unparseable.warnings).toHaveLength(1);
  expect(unparseable.warnings[0]?.message).toContain("initializer");

  const jan5 = Date.UTC(2027, 0, 5);
  expect(ageLabel("0.1.0-nightly.20261231", jan5)).toBe("5d ago");
  expect(ageLabel("2027-01-05", jan5)).toBe("today");
  expect(ageLabel("0.2.0", jan5)).toBe("version 0.2.0");
});

it.effect("fails instead of reporting empty when addingMigrations.test.ts cannot be read", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const emptyDir = yield* fs.makeTempDirectoryScoped();
    const error = yield* Effect.flip(auditCompat(emptyDir));
    expect(error._tag).toBe("PlatformError");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("audits the repository and reports both compat shims and UNUSED_SINCE", () =>
  Effect.gen(function* () {
    const report = yield* auditCompat(ROOT);
    expect(report.warnings).toEqual([]);
    expect(report.shims.some(({ file, kind }) => file.endsWith("resealLegacy.ts") && kind === "upgrade")).toBe(true);
    expect(report.unusedSince.length).toBeGreaterThan(0);

    const formatted = formatAuditReport(report, Date.UTC(2027, 0, 1));
    expect(formatted).toContain("Compat shims (");
    expect(formatted).toContain("resealLegacy.ts:");
    expect(formatted).toContain("Schema UNUSED_SINCE (");
    expect(formatted).toContain("public.appearance.tool_calls is gone");
  }).pipe(Effect.provide(NodeServices.layer)),
);
