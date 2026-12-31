import { expect, it } from "vite-plus/test";

import { isSameRepository, itemKey, nameOf, shortNameOf } from "../contract/Forge.ts";
import { keysIn } from "./keys.ts";

const named = (text: string, where: "branch" | "title") =>
  keysIn(text, where).map(({ project, number }) => `${project}-${number}`);

it("reads the keys of issues in branches, however they are written", () => {
  expect(named("ABC-12", "branch")).toEqual(["ABC-12"]);
  expect(named("feature/abc-12-fix-login", "branch")).toEqual(["ABC-12"]);
  expect(named("ann/ABC-12_ABC-13", "branch")).toEqual(expect.arrayContaining(["ABC-12"]));
  // `_` may be a part of the key, or stand between words.
  expect(named("fix_ABC-12", "branch")).toEqual(["FIX_ABC-12", "ABC-12"]);
  expect(named("main", "branch")).toEqual([]);
  expect(named("v2-1", "branch")).toEqual(["V2-1"]);
});

it("reads in titles only what is written as a key", () => {
  expect(named("ABC-12: top-10 things (XY-3), ABC-12", "title")).toEqual(["ABC-12", "XY-3"]);
  expect(named("xABC-12 ABC-12b ABC-0 A-1", "title")).toEqual([]);
});

it("names issues as their hosts do", () => {
  const forge = { pull: { name: "merge request", short: "MR", sign: "!" }, issuesIn: "repository" as const };
  const ref = { repository: "acme/app", kind: "issue" as const, number: 12 };
  expect([nameOf(ref, forge), shortNameOf(ref, forge)]).toEqual(["acme/app#12", "#12"]);
  expect(nameOf({ ...ref, kind: "pull" }, forge)).toBe("acme/app!12");
  const tracked = { ...ref, repository: "ABC" };
  const tracker = { issuesIn: "project" as const };
  expect([nameOf(tracked, tracker), shortNameOf(tracked, tracker)]).toEqual(["ABC-12", "ABC-12"]);
  // Pull requests are in repositories also where issues are in projects.
  const both = { ...forge, issuesIn: "project" as const };
  const pull = { ...ref, kind: "pull" as const };
  expect([nameOf(pull, both), shortNameOf(pull, both), nameOf(tracked, both)]).toEqual([
    "acme/app!12",
    "!12",
    "ABC-12",
  ]);
});

it("knows a thing by its name in small letters, as hosts do not tell them from capital ones", () => {
  const ref = { repository: "Acme/App", kind: "pull" as const, number: 7 };
  const key = itemKey("https://github.com", ref);
  expect(itemKey("https://github.com", { ...ref, repository: "acme/app" })).toBe(key);
  expect(isSameRepository("Acme/App", "acme/app")).toBe(true);
  expect(isSameRepository("acme/app", "acme/app2")).toBe(false);
  for (const other of [
    itemKey("https://git.acme.dev", ref),
    itemKey(undefined, ref),
    itemKey("https://github.com", { ...ref, kind: "issue" }),
    itemKey("https://github.com", { ...ref, number: 8 }),
  ]) {
    expect(other).not.toBe(key);
  }
});
