import { ProjectId } from "@loft/domain/Project";
import { RepositoryId } from "@loft/domain/Repository";
import type { ChangedFile } from "@loft/domain/Repository";
import { expect, it } from "vite-plus/test";

import { AccountId } from "../src/contract/Forge.ts";
import type { PullFile } from "../src/contract/Forge.ts";
import { adapter } from "../src/testing/fakeForge.ts";
import { picturesOnHost, picturesThere } from "../src/client/changedPictures.ts";

const query = (url: string | undefined) => Object.fromEntries(new URL(url ?? "", "https://loft.example").searchParams);

const there = (more: Partial<ChangedFile>, ...lines: ReadonlyArray<string>) =>
  picturesThere(
    { projectId: ProjectId.make("project"), checkoutId: RepositoryId.make("boats") },
    { path: "art/new map.png", from: null, kind: "Modified", added: null, removed: null, ...more },
    ["diff --git a/map.png b/map.png", ...lines, "Binary files a/map.png and b/map.png differ", ""].join("\n"),
  );
const at = (commit: string, name = "art/a%20%231.png") => `https://forge.example/acme/app/raw/${commit}/${name}`;

it("finds both contents of a picture in a checkout by what its patch says", () => {
  const changed = there({ kind: "Renamed", from: "map&1.png" }, "similarity index 90%", "index 1ab..2cd 100644");

  expect(query(changed?.before)).toEqual({ checkout: "boats", blob: "1ab", path: "map&1.png" });
  expect(query(changed?.now)).toEqual({ path: "art/new map.png", repository: "boats", at: "2cd" });
  expect(Object.keys(there({ kind: "Untracked" }, "index 0000000..2cd") ?? {})).toEqual(["now"]);
  expect(Object.keys(there({ kind: "Deleted" }, "index 1ab..0000000") ?? {})).toEqual(["before"]);
  // Only its mode or its name is another one.
  expect(there({}, "old mode 100644", "new mode 100755")).toBeUndefined();
});

it("finds them on the host by the commits that have them, and only where the host has files", () => {
  const ref = { accountId: AccountId.make("ann"), repository: "acme/app" };
  const github = { ...adapter.forge, address: "https://forge.example", pictures: { here: "^/[^/]+/[^/]+/raw/" } };
  const on = (more: Partial<PullFile>, forge = github) => {
    const { before, now } = picturesOnHost(
      { ref, account: { address: "https://forge.example" }, forge, commit: "aaa" },
      { path: "art/a #1.png", from: null, kind: "Modified", added: 0, removed: 0, patch: null, ...more },
    );
    return [before, now].map((url) => (url === undefined ? "-" : query(url)["address"]));
  };

  expect(on({ commit: "ccc", before: "bbb" })).toEqual([at("bbb"), at("ccc")]);
  expect(on({ before: "bbb", kind: "Renamed", from: "old.png" })).toEqual([at("bbb", "old.png"), at("aaa")]);
  expect(on({ before: "bbb", kind: "Added" })).toEqual(["-", at("aaa")]);
  expect(on({ commit: "bbb", kind: "Deleted" })).toEqual([at("bbb"), "-"]);
  // An older server does not say where the changes begin.
  expect(on({})).toEqual(["-", at("aaa")]);
  expect(on({ path: "../../other/raw/main/a.png" })).toEqual(["-", "-"]);
  expect(on({ before: "bbb" }, { ...github, pictures: { here: "^/uploads/" } })).toEqual(["-", "-"]);
});

it("asks for what Git LFS has of each side, and for what is no picture only to save it", () => {
  const { before, now } = picturesOnHost(
    {
      ref: { accountId: AccountId.make("ann"), repository: "acme/app" },
      account: { address: "https://forge.example" },
      forge: { ...adapter.forge, address: "https://forge.example", pictures: { here: "^/[^/]+/[^/]+/raw/" } },
      commit: "aaa",
      stored: { before: { oid: "1a", size: 7 } },
    },
    { path: "tides.pdf", from: "tides.png", kind: "Renamed", added: 2, removed: 2, patch: null, before: "bbb" },
  );

  expect(query(before)).toEqual(expect.objectContaining({ address: at("bbb", "tides.png"), oid: "1a", size: "7" }));
  expect(query(before)).not.toHaveProperty("saved");
  expect(query(now)).toEqual(expect.objectContaining({ address: at("aaa", "tides.pdf"), saved: "true" }));
  expect(query(now)).not.toHaveProperty("oid");
});
