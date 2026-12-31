import { expect, it } from "vite-plus/test";

import type { CloneStep } from "../Clone.ts";
import { branchesIn, isKeyRefused, isNotFound, makeProgress } from "./cloning.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

it("reads how far git is, also from pieces, and says each step once", () => {
  const told: Array<CloneStep> = [];
  const { take, why } = makeProgress((step) => told.push(step));
  take(bytes("Cloning into './.tides.loft-clone'...\nremote: Counting objects:  50% (1/2)\rremote: Cou"));
  take(bytes("nting objects: 100% (2/2)\rremote: Counting objects: 100% (2/2), done.\n"));
  take(bytes("Receiving objects:   7% (7/100), 1.20 MiB | 2.40 MiB/s\rReceiving objects:   7% (8/100)\r"));
  expect(told).toEqual([
    { _tag: "Works", what: "Counting objects", percent: 50 },
    { _tag: "Works", what: "Counting objects", percent: 100 },
    { _tag: "Works", what: "Receiving objects", percent: 7 },
  ]);
  expect(why()).toBe("");
});

it("says why it failed in the words of git, without what it said on the way", () => {
  const { take, why } = makeProgress(() => {});
  take(bytes("Cloning into './.tides.loft-clone'...\nReceiving objects:   7% (7/100)\r"));
  take(bytes("remote: Repository not found.\nfatal: repository 'https://git.example/tides/' not found"));
  expect(why()).toBe("Repository not found.\nrepository 'https://git.example/tides/' not found");
});

it("reads the branches of a repository, and which one is the main one", () => {
  const heads = "1f0c\trefs/heads/feature/tides\n2e1d\trefs/heads/trunk\n";
  expect(branchesIn(`ref: refs/heads/trunk\tHEAD\n2e1d\tHEAD\n${heads}`)).toEqual({
    main: "trunk",
    branches: ["feature/tides", "trunk"],
  });
  // An older host does not say it, and an empty repository has none.
  expect(branchesIn(`2e1d\tHEAD\n${heads}`).main).toBeNull();
  expect(branchesIn("")).toEqual({ main: null, branches: [] });
});

it("tells a key that is refused from all else that goes wrong", () => {
  const remote = "git@github.com:acme/tides.git";
  const denied = "git@github.com: Permission denied (publickey).\nCould not read from remote repository.";
  expect(isKeyRefused(remote, denied)).toBe(true);
  expect(isKeyRefused(remote, "Repository not found.\nCould not read from remote repository.")).toBe(false);
  expect(isKeyRefused("https://github.com/acme/tides.git", denied)).toBe(false);
  expect(isKeyRefused(remote, "could not create work tree dir 'tides': Permission denied")).toBe(false);
});

it.each([
  "could not read Username for 'https://github.com': terminal prompts disabled",
  "Repository not found.\nrepository 'https://github.com/acme/tides.git/' not found",
  "Authentication failed for 'https://github.com/acme/tides.git/'",
  "ERROR: Repository not found.\nCould not read from remote repository.",
  "'acme/tides.git' does not appear to be a git repository",
])("knows by %j that the host shows no such repository", (said) => {
  expect(isNotFound(said)).toBe(true);
});

it.each([
  "Could not resolve host: github.com",
  "Remote branch winter not found in upstream origin",
  "sh: git: not found",
  "The requested URL returned error: 500",
])("takes %j for something else", (said) => {
  expect(isNotFound(said)).toBe(false);
});
