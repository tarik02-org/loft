import { expect, it } from "vite-plus/test";

import { foldsOf } from "./folds.ts";
import { attributesIn } from "./gitattributes.ts";

const folds = (text: string, ...paths: ReadonlyArray<string>) => {
  const says = attributesIn(text);
  return paths.map((path) => foldsOf(path, says(path)) ?? "-").join(" ");
};

// Each was compared with what `git check-attr` says.
it("finds files by patterns as Git does", () => {
  const on = (pattern: string, ...paths: ReadonlyArray<string>) =>
    folds(`${pattern} linguist-generated`, ...paths).replaceAll("generated", "+");

  expect(on("*.gen.ts", "a.gen.ts", "deep/er/.gen.ts", "a.gen.tsx")).toBe("+ + -");
  expect(on("/a.ts", "a.ts", "src/a.ts")).toBe("+ -");
  expect(on("src/*.ts", "src/a.ts", "src/deep/a.ts", "x/src/a.ts")).toBe("+ - -");
  expect(on("dist/**", "dist/a", "dist/a/b", "dist", "x/dist/a")).toBe("+ + - -");
  expect(on("**/dist/**", "dist/a", "x/y/dist/a/b", "distant/a")).toBe("+ + -");
  expect(on("a/**/z", "a/z", "a/b/c/z", "a/b/c")).toBe("+ + -");
  expect(on("dist/", "dist", "dist/a")).toBe("- -");
  expect(on("v[0-9]?.sql", "v1a.sql", "va1.sql", "v12.sql")).toBe("+ - +");
  expect(on("[!a-c]*", "a", "d", "x/b", "x/e")).toBe("- + - +");
  expect(on(String.raw`\*.ts`, "*.ts", "a.ts")).toBe("+ -");
  expect(on('"with space.ts"', "with space.ts", "with")).toBe("+ -");
  // Braces, brackets with a sign before them and a leading `!` mean nothing to it.
  expect(on("{a,b}.ts", "a.ts", "{a,b}.ts")).toBe("- +");
  expect(on("!(a).ts", "b.ts")).toBe("-");
});

it("goes by the last line about a file, and by a no before what Loft takes it for", () => {
  const text = [
    "# *.md linguist-generated",
    "*.ts linguist-generated=true eol=lf",
    "src/*.ts -linguist-generated",
    "src/made.ts linguist-generated",
    "third/** linguist-vendored",
    "pnpm-lock.yaml linguist-generated=false",
    "old.ts !linguist-generated",
    "\t",
  ].join("\r\n");

  expect(folds(text, "a.ts", "src/a.ts", "src/made.ts", "third/a.c", "a.md", "old.ts")).toBe(
    "generated - generated vendored - -",
  );
  expect(folds(text, "pnpm-lock.yaml", "app/yarn.lock", "go.sum")).toBe("- generated -");
});

it("tells a diff that nobody wants from files that are no text", () => {
  const text = "*.csv -diff\n*.bin binary\n*.png -diff\n*.lock -diff";
  expect(folds(text, "a.csv", "a.bin", "a.png", "yarn.lock")).toBe("noDiff - - noDiff");
});

it("takes no longer for a pattern that is made to take long", () => {
  const before = performance.now();
  folds(`${"*a".repeat(60)}b linguist-generated\n`.repeat(50), ...Array.from({ length: 20 }, () => "a".repeat(250)));
  expect(performance.now() - before).toBeLessThan(5000);
});
