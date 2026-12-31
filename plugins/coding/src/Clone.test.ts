import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { NewClone, folderOf, isFolderName, overHttps, pastedIn } from "./Clone.ts";

const isNewClone = Schema.is(NewClone);
const HOSTS = [
  { address: "https://github.com", repositories: "^/(?<repository>[^/]+/[^/]+)(?=/|$)" },
  { address: "https://git.acme.dev", repositories: "^/(?<repository>[^/]+/.+?)(?=/-/|/?$)" },
  { address: "https://acme.atlassian.net" },
];

it.each([
  ["https://github.com/acme/tides", "https://github.com/acme/tides.git"],
  [" https://github.com/acme/tides.git ", "https://github.com/acme/tides.git"],
  // Any page in it is of it.
  ["https://github.com/acme/tides/tree/main/src?tab=readme#top", "https://github.com/acme/tides.git"],
  ["https://github.com/acme/tides/pull/12/files", "https://github.com/acme/tides.git"],
  ["https://git.acme.dev/sea/web/tides/-/merge_requests/3", "https://git.acme.dev/sea/web/tides.git"],
  ["https://git.acme.dev/sea/web/tides/", "https://git.acme.dev/sea/web/tides.git"],
  // Of a host that nobody knows it is as git would take it.
  ["https://git.example/tides", "https://git.example/tides"],
  ["http://127.0.0.1:8080/deep/down/tides.git/", "http://127.0.0.1:8080/deep/down/tides.git"],
  ["git@github.com:acme/tides.git", "git@github.com:acme/tides.git"],
  ["ssh://git@git.example:2222/acme/tides.git", "ssh://git@git.example:2222/acme/tides.git"],
])("takes %s for the address of a repository", (text, remote) => {
  expect(pastedIn(text, HOSTS)?.remote).toBe(remote);
  expect(folderOf(remote)).toBe("tides");
});

it("leaves out a name and a password, which git would write down", () => {
  expect(pastedIn("https://mira:s3cret@git.example/tides.git", HOSTS)?.remote).toBe("https://git.example/tides.git");
  expect(pastedIn("https://s3cret@github.com/acme/tides", HOSTS)?.remote).toBe("https://github.com/acme/tides.git");
  expect(pastedIn("ssh://git:s3cret@git.example/tides.git", HOSTS)?.remote).toBe("ssh://git@git.example/tides.git");
});

it.each([
  "tides",
  "acme/tides",
  "",
  "https://github.com/acme",
  "https://github.com",
  "/srv/git/tides.git",
  "file:///srv/git/tides.git",
  "ext::sh -c id",
  "--upload-pack=id",
  "-x@github.com:acme/tides",
  "C:\\work\\tides",
  "tides: the second",
])("takes “%s” for no address", (text) => {
  expect(pastedIn(text, HOSTS)).toBeUndefined();
});

it("takes only names for a folder that are one folder", () => {
  expect(["tides", "tides 2", ".tides", "-tides"].map(isFolderName)).toEqual([true, true, true, true]);
  expect(["", ".", "..", "a/b", "a\\b", "../tides"].map(isFolderName)).toEqual(Array.from({ length: 6 }, () => false));
});

it("hands git no address that the app would not have sent", () => {
  const wanted = { environmentId: "here", folder: "/home/mira", name: "tides" };
  const isTaken = (remote: string) => isNewClone({ ...wanted, remote });
  expect(["https://github.com/acme/tides.git", "git@github.com:acme/tides.git"].map(isTaken)).toEqual([true, true]);
  const from = { ...wanted, remote: "https://github.com/acme/tides.git" };
  expect(["summer/timetable", "--upload-pack=id", ""].map((branch) => isNewClone({ ...from, branch }))).toEqual([
    true,
    false,
    false,
  ]);
  expect(
    ["https://mira:s3cret@github.com/acme/tides", "/srv/git/tides", "ext::sh -c id", "--upload-pack=id"].map(isTaken),
  ).toEqual([false, false, false, false]);
});

it("knows the same repository over HTTPS where its host is known", () => {
  const [github, own, other] = [
    "git@github.com:acme/tides.git",
    "ssh://git@git.acme.dev:2222/sea/web/tides.git",
    "git@git.example:acme/tides.git",
  ].map((remote) => overHttps(remote, HOSTS)?.remote);
  expect(github).toBe("https://github.com/acme/tides.git");
  expect(own).toBe("https://git.acme.dev/sea/web/tides.git");
  expect(other).toBeUndefined();
});
