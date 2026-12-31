import { expect, it } from "vite-plus/test";

import { splitMessage } from "../contract/Forge.ts";
import { commitOfMention, mentionOfCommit, refOfMention } from "../mention.ts";
import { commitAt, itemAt, pathOn } from "../pages.ts";
import { repositoryOn } from "./addresses.ts";

it("finds the repository of a git remote on its host, however it is written", () => {
  for (const remote of [
    "https://github.com/acme/app.git",
    "https://GitHub.com/acme/app/",
    "git@github.com:acme/app.git",
    "github.com:acme/app",
    "ssh://git@github.com:22/acme/app.git",
  ]) {
    expect([remote, repositoryOn("https://github.com", remote)]).toEqual([remote, "acme/app"]);
  }
  expect(repositoryOn("https://git.acme.dev", "git@git.acme.dev:web/shop/app.git")).toBe("web/shop/app");
  for (const remote of [
    "git@gitlab.com:acme/app.git",
    "/srv/git/app.git",
    "https://evil.dev/github.com/acme/app",
    "C:\\app",
    "git@github.com:acme/..",
    "git@github.com:../user",
  ]) {
    expect([remote, repositoryOn("https://github.com", remote)]).toEqual([remote, undefined]);
  }
});

it.each([
  ["a1/acme/app/12", "acme/app"],
  ["a1/acme/.github/12", "acme/.github"],
  // They would lead to another place at the host.
  ["a1/../user/12", undefined],
  ["a1/acme/../12", undefined],
  ["a1/./app/12", undefined],
])("reads in the mention %s the repository %s", (id, repository) => {
  expect(refOfMention("pull", id)?.repository).toBe(repository);
});

it("knows a host that is below a path of another", () => {
  const address = "https://acme.dev/gitlab";
  expect(repositoryOn(address, "https://acme.dev/gitlab/web/app.git")).toBe("web/app");
  expect(repositoryOn(address, "git@acme.dev:web/app.git")).toBe("web/app");
  expect(pathOn(address, "https://acme.dev/gitlab/web/app/-/issues/1")).toBe("/web/app/-/issues/1");
  expect(pathOn(address, "https://acme.dev/other/web/app/-/issues/1")).toBeUndefined();
});

const CODE = [
  {
    kind: "pull" as const,
    path: String.raw`^/(?<repository>[^/]+/[^/]+)/pull/(?<number>\d+)(?=/|$)(?<changes>/files(?=/|$))?`,
  },
];
const KEYS = [{ kind: "issue" as const, path: String.raw`^/browse/(?<repository>[A-Z]+)-(?<number>\d+)(?=/|$)` }];

const pagesOf = (kind: string) => (kind === "code" ? CODE : kind === "keys" ? KEYS : undefined);

it("knows what a page is of by the hosts that there are accounts on, and by nothing else", () => {
  const hosts = [
    { kind: "code", address: "https://github.com" },
    { kind: "code", address: "https://git.acme.dev" },
    { kind: "code", address: "https://acme.dev/git" },
    { kind: "keys", address: "https://acme.atlassian.net" },
    { kind: "away", address: "https://away.dev" },
  ];
  const pull = { repository: "acme/app", kind: "pull", number: 12, isOfChanges: false };
  for (const [page, item] of [
    ["https://github.com/acme/app/pull/12", { ...pull, address: "https://github.com" }],
    ["https://GitHub.com/acme/app/pull/12#issuecomment-1", { ...pull, address: "https://github.com" }],
    ["https://github.com/acme/app/pull/12/files?w=1", { ...pull, isOfChanges: true, address: "https://github.com" }],
    ["https://git.acme.dev/acme/app/pull/12", { ...pull, address: "https://git.acme.dev" }],
    ["https://acme.dev/git/acme/app/pull/12", { ...pull, address: "https://acme.dev/git" }],
    [
      "https://acme.atlassian.net/browse/ABC-7?focusedCommentId=1",
      { repository: "ABC", kind: "issue", number: 7, isOfChanges: false, address: "https://acme.atlassian.net" },
    ],
    // No account is there, it only looks like one, its plugin does not run, or it is of something else.
    ["https://gitlab.com/acme/app/pull/12", undefined],
    ["https://github.com.evil.dev/acme/app/pull/12", undefined],
    ["https://github.com@evil.dev/acme/app/pull/12", undefined],
    ["https://github.com:8443/acme/app/pull/12", undefined],
    ["https://acme.dev/acme/app/pull/12", undefined],
    ["https://away.dev/acme/app/pull/12", undefined],
    ["https://github.com/acme/app", undefined],
    ["mailto:ann@github.com", undefined],
    ["not an address", undefined],
  ] as const) {
    expect([page, itemAt(page, hosts, pagesOf)]).toEqual([page, item]);
  }
});

it("knows commits by the same hosts, with the pull request that the address says", () => {
  const pages = [
    String.raw`^/(?<repository>[^/]+/[^/]+)/(?:commit|pull/(?<pull>\d+)/commits)/(?<commit>[0-9a-f]{7,64})$`,
  ];
  const hosts = [
    { kind: "code", address: "https://git.acme.dev" },
    { kind: "keys", address: "https://acme.atlassian.net" },
  ];
  const at = (page: string) => commitAt(page, hosts, (kind) => (kind === "code" ? pages : undefined));
  const commit = { address: "https://git.acme.dev", repository: "acme/app", commit: "73a1f85" };
  expect(at("https://git.acme.dev/acme/app/commit/73a1f85#diff-1")).toEqual({ ...commit, pull: undefined });
  expect(at("https://git.acme.dev/acme/app/pull/361/commits/73a1f85")).toEqual({ ...commit, pull: 361 });
  expect(at("https://github.com/acme/app/commit/73a1f85")).toBeUndefined();
  expect(at("https://acme.atlassian.net/acme/app/commit/73a1f85")).toBeUndefined();
});

it.each([
  ["a1/acme/app/73a1f85", { repository: "acme/app", commit: "73a1f85" }],
  ["a1/acme/web/app/73a1f85", { repository: "acme/web/app", commit: "73a1f85" }],
  ["a1/acme/app/-/361/73a1f85", { repository: "acme/app", commit: "73a1f85", pull: 361 }],
  // Digits alone are an ID too.
  ["a1/acme/app/1234567", { repository: "acme/app", commit: "1234567" }],
])("reads the mention of a commit %s, and writes it so", (id, ref) => {
  const read = commitOfMention(id);
  expect(read).toEqual({ accountId: "a1", ...ref });
  expect(read && mentionOfCommit(read)).toEqual({ kind: "commit", id });
});

it.each(["a1/acme/app/main", "a1/acme/app/73a1", "a1/../user/73a1f85", "a1/acme/app/73a1f85/..", "73a1f85", ""])(
  "takes “%s” for no commit",
  (id) => {
    expect(commitOfMention(id)).toBeUndefined();
  },
);

it("takes the first line of a message for its title", () => {
  expect(splitMessage("Fix login\r\n\r\nIt was broken.\n\nFor good.\n")).toEqual({
    title: "Fix login",
    body: "It was broken.\n\nFor good.",
  });
  expect(splitMessage("Fix login")).toEqual({ title: "Fix login", body: "" });
});
