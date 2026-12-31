import * as Slug from "@loft/utils/Slug";
import type { SkillFile } from "@loft/domain/Skill";
import { expect, it } from "vite-plus/test";

import { foldersFound, placedIn } from "#/components/settings/skills/repositoryChoice.ts";
import { refsFound } from "@loft/plugin/kit/refs";
import { changedFiles, isProgram, repositoryIn } from "#/components/settings/skills/skillFiles.ts";

it("understands the address of a folder's page as well as that of a repository", () => {
  const url = "https://github.com/anthropics/skills";
  const pages = [
    url,
    `${url}/`,
    `${url}/tree/main`,
    `${url}/tree/main/skills/pdf`,
    `${url}/blob/main/skills/pdf/SKILL.md`,
    "https://gitlab.com/a/b/c/-/tree/v2/my%20skills/",
  ];
  expect(pages.map(repositoryIn)).toEqual([
    { url, ref: null, folder: "" },
    { url, ref: null, folder: "" },
    { url, ref: "main", folder: "" },
    { url, ref: "main", folder: "skills/pdf" },
    { url, ref: "main", folder: "skills/pdf" },
    { url: "https://gitlab.com/a/b/c", ref: "v2", folder: "my skills" },
  ]);
  expect(repositoryIn("git@host:a/b.git")).toEqual({ url: "git@host:a/b.git", ref: null, folder: "" });
});

it("proposes a name that the rules take", () => {
  expect(["PDF_Processing", " --a--b-- ", `${"x".repeat(63)} y`].map((text) => Slug.of(text))).toEqual([
    "pdf-processing",
    "a-b",
    "x".repeat(63),
  ]);
});

const file = (path: string, digest: string, isExecutable = false): SkillFile => ({
  path,
  digest,
  isExecutable,
  size: 1,
});

it("lists what a newer version adds, changes and removes, and what can be run from now on", () => {
  const before = [file("SKILL.md", "1"), file("gone", "2"), file("run", "3"), file("same", "4")];
  const after = [file("SKILL.md", "5"), file("added", "6"), file("run", "3", true), file("same", "4")];
  const changes = changedFiles(before, after).map((change) => [
    change.path,
    change.before?.digest,
    change.after?.digest,
  ]);
  expect(changes).toEqual([
    ["SKILL.md", "1", "5"],
    ["added", undefined, "6"],
    ["gone", "2", undefined],
    ["run", "3", "3"],
  ]);
  expect([file("a.py", ""), file("a", "", true), file("a.md", "")].map(isProgram)).toEqual([true, true, false]);
});

it("knows a branch in an address by those that there are, also with slashes in its name", () => {
  const refs = { main: "main", branches: ["feature", "feature/tides", "main"], tags: ["v1"] };
  const placed = (ref: string | null, folder = "") => placedIn({ ref, folder }, refs);
  expect(placed("feature", "tides/skills/pdf")).toEqual({ ref: "feature/tides", folder: "skills/pdf" });
  expect(placed("feature", "tidesmen")).toEqual({ ref: "feature", folder: "tidesmen" });
  expect(placed("gone", "skills")).toEqual({ ref: "gone", folder: "skills" });
  expect(placed(null)).toEqual({ ref: null, folder: "" });
});

it("has the main branch first, and folders with skills before others", () => {
  const refs = { main: "main", branches: ["a", "main", "mainly"], tags: ["v1"] };
  expect(refsFound(refs, "")).toEqual({ branches: ["main", "a", "mainly"], tags: ["v1"], more: 0 });
  expect(refsFound(refs, "ly")).toEqual({ branches: ["mainly"], tags: [], more: 0 });

  const folders = ["", "a", "skills", "skills/pdf", "skills/pdf-forms", "z"].map((path) => ({
    path,
    skills: path === "a" ? 0 : 1,
  }));
  const names = (at: string, words: string) =>
    foldersFound(folders, at, words).rows.map(({ name, goesOn }) => `${name}${goesOn ? "/" : ""}`);
  expect(names("", "")).toEqual(["skills/", "z", "a"]);
  expect(names("skills", "")).toEqual(["pdf", "pdf-forms"]);
  expect(names("", "PDF")).toEqual(["skills/pdf", "skills/pdf-forms"]);
});
