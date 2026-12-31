import { expect, it } from "vite-plus/test";

import { mainBranchOf, parseDiff, parseStatus } from "./git.ts";

it("finds the main branch by what origin says, and else by its name", () => {
  const all = "refs/heads/main \nrefs/remotes/origin/HEAD refs/remotes/origin/trunk\nrefs/remotes/origin/trunk \n";
  expect(mainBranchOf(all)).toBe("refs/remotes/origin/trunk");
  // One that origin does not have any more.
  expect(mainBranchOf("refs/remotes/origin/HEAD refs/remotes/origin/gone\nrefs/heads/master \n")).toBe(
    "refs/heads/master",
  );
  expect(mainBranchOf("refs/remotes/origin/topic \n")).toBeUndefined();
});

it("reads names as they are, with tabs and line breaks", () => {
  const raw = ":100644 100644 a b M\0a\tb\nc\0:100644 100644 a b R090\0old\0new\0";
  const lines = "1\t2\ta\tb\nc\u00003\t0\t\0old\0new\0";
  expect(parseDiff(raw + lines, new Set(), { areAllCounted: false })).toEqual([
    { path: "a\tb\nc", from: null, kind: "Modified", added: 1, removed: 2 },
    { path: "new", from: "old", kind: "Renamed", added: 3, removed: 0 },
  ]);
});

const entry = (letter: string, path: string) => `:100644 100644 1111111 2222222 ${letter}\0${path}\0`;

it("leaves out what an older git names though nothing of it counts", () => {
  const printed = `${entry("M", "spaces")}${entry("M", "words")}${entry("M", "picture")}${entry("U", "both")}1\t2\twords\0-\t-\tpicture\0`;
  const named = (areAllCounted: boolean) =>
    parseDiff(printed, new Set(["both"]), { areAllCounted }).map(({ path }) => path);
  expect(named(true)).toEqual(["words", "picture", "both"]);
  expect(named(false)).toEqual(["spaces", "words", "picture", "both"]);
});

it("takes no end that was cut off for the name of a file", () => {
  expect(parseStatus("# branch.head main\0? whole.txt\0? par").untracked).toEqual(["whole.txt"]);
  const cut = `${entry("M", "whole")}:100644 100644 1111111 2222222 R086\0old\0ne`;
  expect(parseDiff(cut, new Set(), { areAllCounted: false }).map(({ path }) => path)).toEqual(["whole"]);
});
