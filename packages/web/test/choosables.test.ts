import { OfferId, SkillName } from "@loft/domain/Skill";
import type { FoundSkill, Skill, SkillPlace } from "@loft/domain/Skill";
import { expect, it } from "vite-plus/test";

import {
  choosablesOf,
  chosenIn,
  folderAround,
  NO_TICKS,
  sayChosen,
  titleOf,
} from "#/components/settings/skills/choosables.ts";

const URL = "https://git.example/tides/skills";
const place = (more: Partial<Extract<SkillPlace, { _tag: "Repository" }>> = {}): SkillPlace => ({
  _tag: "Repository",
  url: URL,
  ref: null,
  folder: "",
  credential: null,
  ...more,
});
const version = (digest: string) => ({ digest, commit: null, description: "", notes: [] });
const found = (folder: string, digest = "1", problems: ReadonlyArray<string> = []): FoundSkill => ({
  ...version(digest),
  folder,
  name: "",
  files: [],
  problems,
});
const taken = (name: string, folder: string, url = URL, ref: string | null = null): Skill => ({
  name: SkillName.make(name),
  source: { _tag: "Repository", url, ref, folder, credential: null },
  current: version("1"),
  newer: null,
  updatedAt: 0,
  checkedAt: 0,
  problem: null,
});
const offerOf = (...skills: ReadonlyArray<FoundSkill>) => ({ id: OfferId.make("offer"), skills });
const KNOWN = [
  taken("same", "a/same"),
  taken("ours", "a/newer", "git@git.example:tides/skills.git"),
  taken("gone", "b/gone"),
  taken("elsewhere", "a/new", "https://git.example/other"),
  taken("of-branch", "a/new", URL, "dev"),
];
const drawn = (all: ReturnType<typeof choosablesOf>) =>
  all.map((one) => [titleOf(one), one.taken !== undefined, one.isNewer, one.found !== undefined]);

it("puts what is here beside what is there, and first what somebody has to decide about", () => {
  const offer = offerOf(found("a/broken", "1", ["no"]), found("a/new"), found("a/newer", "2"), found("a/same"));
  expect(drawn(choosablesOf(offer, place(), KNOWN))).toEqual([
    ["ours", true, true, true],
    ["gone", true, false, false],
    ["same", true, false, true],
    ["broken", false, false, true],
    ["new", false, false, true],
  ]);
});

it("calls nothing gone that is in a folder where nobody has looked, and offers no version that is broken", () => {
  const all = choosablesOf(offerOf(found("a/newer", "2", ["no"])), place({ folder: "a" }), KNOWN);
  expect(drawn(all)).toEqual([
    ["same", true, false, false],
    ["ours", true, false, true],
  ]);
  // A folder that only begins alike is another one.
  expect(choosablesOf(offerOf(found("b")), place({ folder: "b/go" }), KNOWN)).toHaveLength(1);
  // An upload is from nowhere, whatever it has in it.
  expect(drawn(choosablesOf(offerOf(found("a/same")), undefined, KNOWN))).toEqual([["same", false, false, true]]);
});

it("makes one step of all ticks, with the versions that were seen", () => {
  const all = choosablesOf(offerOf(found("a/new"), found("a/newer", "2"), found("a/same")), place(), KNOWN);
  const chosen = (ticks: Partial<typeof NO_TICKS>) =>
    chosenIn(all, { ...NO_TICKS, ...ticks }, () => SkillName.make("fresh"));
  expect(chosen({})).toEqual({ add: [], update: [], remove: [] });
  const each = chosen({
    added: new Set(["a/new"]),
    updated: new Set(["a/newer"]),
    dropped: new Set(["b/gone", "a/same"]),
  });
  expect(each).toEqual({
    add: [{ folder: "a/new", name: "fresh" }],
    update: [{ name: "ours", digest: "1" }],
    remove: [
      { name: "gone", digest: "1" },
      { name: "same", digest: "1" },
    ],
  });
  expect(sayChosen(each)).toBe("Add 1, update 1, remove 2");
  // One that goes is not brought up to date first.
  const both = chosen({ updated: new Set(["a/newer"]), dropped: new Set(["a/newer"]) });
  expect(both).toEqual({ add: [], update: [], remove: [{ name: "ours", digest: "1" }] });
  expect(sayChosen(both)).toBe("Remove 1");
});

it("finds the folder that several are in", () => {
  expect(folderAround(["skills/a/x", "skills/ab/y"])).toBe("skills");
  expect(folderAround(["skills/a/x", "skills/a/y"])).toBe("skills/a");
  expect(folderAround(["skills/a"])).toBe("skills/a");
  expect(folderAround(["a", "b"])).toBe("");
  expect(folderAround([])).toBe("");
});
