import { expect, it } from "@effect/vitest";

import { goneIn, wrongIn } from "./Documents.ts";

const FILES = ["README.md", "docs/one.md", "docs/two.md", "packages/server/src/a.ts", "packages/server/src/b.ts"];
const inOne = (text: string) =>
  wrongIn(FILES, [
    { name: "docs/one.md", text },
    { name: "docs/two.md", text: "# Two\n\n## Its `parts`, by name\n" },
  ]);

it("knows links to documents, and to headings in them", () => {
  expect(
    inOne("[two](two.md), [parts](two.md#its-parts-by-name), [up](../README.md), [web](https://a.example)"),
  ).toEqual([]);
  expect(inOne("# One\n\n[three](three.md)\n[gone](two.md#gone) and [here](#one)")).toEqual([
    "docs/one.md:3 this link leads nowhere: three.md",
    "docs/one.md:4 this link leads nowhere: two.md#gone",
  ]);
});

it("knows sources by the end of their path, several at once, and by a pattern", () => {
  expect(inOne("`a.ts`, `src/{a,b}.ts`, `server/src/*.ts` and `node packages/server/src/a.ts --check`")).toEqual([]);
  expect(inOne("As `c.ts` says.\n\nAnd `src/{a,c}.ts`.")).toEqual([
    "docs/one.md:1 there is no such file: c.ts",
    "docs/one.md:3 there is no such file: src/{a,c}.ts",
  ]);
});

it("leaves blocks of code alone, and counts their lines", () => {
  expect(inOne("```sh\nnode c.ts `c.ts`\n```\n`c.ts`")).toEqual(["docs/one.md:4 there is no such file: c.ts"]);
});

it("knows pages that sources speak of, and passes over examples without a folder", () => {
  const text = [
    "/** As `docs/one.md` says, and `docs/three.md`. */",
    'const example = "docs/plan.md";',
    'const why = "docs/guide/gone.md says how";',
    "  // docs/gone.md has more.",
  ].join("\n");
  expect(goneIn(FILES, [{ name: "packages/server/src/a.ts", text }])).toEqual([
    "packages/server/src/a.ts:1 there is no such page: docs/three.md",
    "packages/server/src/a.ts:3 there is no such page: docs/guide/gone.md",
    "packages/server/src/a.ts:4 there is no such page: docs/gone.md",
  ]);
});
