import { expect, it } from "@effect/vitest";

import { listed, without, wrongIn } from "./Older.ts";

const LIST = `/** "no/entry.ts", */
export const OLDER_MAKERS = new Set([
  "packages/a.ts",
  "packages/b.ts",
]);
export const OLDER_SERVICES = new Set([
  "packages/b.ts",
]);
`;
const isThere = () => true;

it("reads the files of both lists, and takes one out of both", () => {
  expect(listed(LIST)).toEqual(["packages/a.ts", "packages/b.ts"]);
  expect(listed(without(LIST, ["packages/b.ts"], ["packages/b.ts"]))).toEqual(["packages/a.ts"]);
});

it("takes a file out of one list, and leaves it in the other", () => {
  expect(without(LIST, ["packages/b.ts"], []).match(/packages\/b\.ts/g)).toHaveLength(1);
});

it("lets the lists get shorter, and not longer", () => {
  const shorter = without(LIST, ["packages/b.ts"], ["packages/b.ts"]);
  expect(wrongIn(shorter, LIST, isThere)).toEqual([]);
  expect(wrongIn(LIST, LIST, isThere)).toEqual([]);
  expect(wrongIn(LIST, shorter, isThere)).toEqual([
    "packages/lint/src/older.ts: nothing is added to it. Mend packages/b.ts: node packages/ci/src/services/main.ts packages/b.ts",
  ]);
});

it("keeps the two lists apart", () => {
  const inBoth = LIST.replace("OLDER_SERVICES = new Set([\n", 'OLDER_SERVICES = new Set([\n  "packages/a.ts",\n');
  expect(wrongIn(inBoth, LIST, isThere)).toEqual([
    "packages/lint/src/older.ts: nothing is added to it. Mend packages/a.ts: node packages/ci/src/services/main.ts packages/a.ts",
  ]);
});

it("tells of a file that is gone", () => {
  expect(wrongIn(LIST, LIST, (file) => file !== "packages/a.ts")).toEqual([
    "packages/lint/src/older.ts: packages/a.ts is gone, so take it out",
  ]);
});
