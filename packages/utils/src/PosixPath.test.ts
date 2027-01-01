import { expect, it } from "vite-plus/test";

import * as PosixPath from "./PosixPath.ts";

it.each([
  ["/home/loft/notes.md", "notes.md", "/home/loft"],
  ["/notes.md", "notes.md", "/"],
  ["/", "", "/"],
])("knows the name of %s, and what it is in", (path, name, parent) => {
  expect([PosixPath.name(path), PosixPath.parent(path)]).toEqual([name, parent]);
});

it("knows the name of a folder with a slash at its end, and of a path from somewhere", () => {
  expect([PosixPath.name("/home/loft/"), PosixPath.name("notes.md")]).toEqual(["loft", "notes.md"]);
});

it.each([
  ["a//b/./c/", "/home", "/home/a/b/c"],
  ["../b", "/home/a", "/home/b"],
  ["/../../etc", "/home", "/etc"],
  ["", "/", "/"],
])("makes %s from %s plain", (path, from, plain) => {
  expect(PosixPath.normalize(path, from)).toBe(plain);
});

it.each([
  ["/home/mira", "~/work/tides", "/home/mira/work/tides"],
  ["/home/mira", "../boats/", "/home/mira/boats"],
  ["/home/mira", "/srv//api", "/srv/api"],
  ["/home/mira", "~tides", "/home/mira/work/~tides"],
  ["C:/Users/mira", "~\\tides", "C:/Users/mira/tides"],
  ["C:/Users/mira", "D:\\boats", "D:/boats"],
])("knows for the home folder %s what somebody in work means by %s", (home, path, whole) => {
  expect(PosixPath.resolve(`${home}/work`, home, path)).toBe(whole);
});

it.each([
  ["D:\\my\\tides\\", "D:/my/tides"],
  ["/srv//api/", "/srv/api"],
])("knows what %s means also where the home folder is not known", (path, whole) => {
  expect(PosixPath.resolve("/", "", path)).toBe(whole);
});

it.each([
  ["/a", "b/c", "/a/b/c"],
  ["/a/", "b", "/a/b"],
  ["/", "b", "/b"],
  ["/a", "", "/a"],
])("joins %s and %s", (folder, path, whole) => {
  expect(PosixPath.join(folder, path)).toBe(whole);
});

it.each([
  ["/a/b", "/a", true],
  ["/a", "/a", true],
  ["/ab", "/a", false],
  ["/a", "/", true],
])("tells whether %s is in %s", (path, folder, is) => {
  expect(PosixPath.isWithin(path, folder)).toBe(is);
});

it.each([
  ["/dest/", "/src/report.txt", "/dest/report.txt"],
  ["/dest/renamed.txt", "/src/report.txt", "/dest/renamed.txt"],
  ["prefix/", "dir/archive.tar.gz", "prefix/archive.tar.gz"],
])("places a copy into %s from %s as %s", (to, from, target) => {
  expect(PosixPath.inFolder(to, from)).toBe(target);
});
