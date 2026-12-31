import { expect, it } from "vite-plus/test";

import { accessAt, isGiven, ticketOf } from "./Computer.ts";

const given = (folder: string, ...paths: ReadonlyArray<string>) =>
  paths.map((path) => isGiven({ folders: [{ path: folder, access: "read" }] }, path));

it("knows what lies in a folder that agents have, and not what only begins like it", () => {
  expect(
    given("/home/kim/site", "/home/kim/site", "/home/kim/site/a.mov", "/home/kim/site-2/a.mov", "/home/kim"),
  ).toEqual([true, true, false, false]);
  expect(given("C:\\Users\\Kim\\", "C:\\Users\\Kim\\a.mov", "C:/Users/Kim", "C:\\Users")).toEqual([true, true, false]);
  expect(isGiven({ folders: [] }, "/home/kim")).toBe(false);
});

it("goes by the narrowest folder that holds a path", () => {
  const folders = [
    { path: "/home/kim/.ssh", access: "none" },
    { path: "/home/kim", access: "read" },
    { path: "/home/kim/work", access: "write" },
  ] as const;
  const at = (path: string) => [accessAt({ folders }, path), isGiven({ folders }, path)];
  expect([at("/home/kim/notes.txt"), at("/home/kim/work/a"), at("/home/kim/.ssh/key"), at("/home/lee")]).toEqual([
    ["read", true],
    ["write", true],
    ["none", false],
    [undefined, false],
  ]);
});

it("finds what was dropped by its own path, and by that of what is in it", () => {
  const [film, holidays] = [{ path: "/home/kim/film.mov" }, { path: "/home/kim/holidays" }];
  const of = (path: string) => ticketOf([film, holidays], path);
  expect([of("/home/kim/film.mov"), of("/home/kim/holidays/sea/1.png"), of("/home/kim/film.mov.txt")]).toEqual([
    film,
    holidays,
    undefined,
  ]);
});
