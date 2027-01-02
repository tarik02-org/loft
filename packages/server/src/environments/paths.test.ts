import { expect, it } from "vite-plus/test";

import { beginsIn } from "./paths.ts";

it("begins in a folder of the person by ~, and by ~ alone where what runs is at home", () => {
  const mac = { home: "/Users/kim/.loft/link/home", personHome: "/Users/kim" };
  const windows = { home: "C:\\Users\\kim\\.loft\\link\\home", personHome: "C:\\Users\\kim" };
  expect(["~", "~/work", "/Users/kim/work", "notes"].map((folder) => beginsIn(folder, mac))).toEqual([
    mac.home,
    "/Users/kim/work",
    "/Users/kim/work",
    `${mac.home}/notes`,
  ]);
  expect(["~", "~\\work", "~/work", "D:\\work"].map((folder) => beginsIn(folder, windows))).toEqual([
    windows.home,
    "C:\\Users\\kim\\work",
    "C:\\Users\\kim/work",
    "D:\\work",
  ]);
});
