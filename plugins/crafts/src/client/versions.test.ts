import { expect, it } from "vite-plus/test";

import { placeOf } from "./versions.ts";

it("follows the newest until somebody goes back, and leads there again", () => {
  expect(placeOf(3, 3, undefined)).toEqual({ label: "Version 3 of 3", back: 2, on: undefined });
  expect(placeOf(3, 3, 2)).toEqual({ label: "Version 2 of 3", back: 1, on: "newest" });
  expect(placeOf(3, 3, 1)).toEqual({ label: "Version 1 of 3", back: undefined, on: 2 });
});

it("has the file as it is now behind the versions, if it is none of them", () => {
  expect(placeOf(2, null, undefined)).toEqual({ label: "Now", back: 2, on: undefined });
  expect(placeOf(2, null, 2)).toEqual({ label: "Version 2 of 2", back: 1, on: "newest" });
});

it("leads nowhere where no agent has shown anything", () => {
  expect(placeOf(0, null, undefined)).toEqual({ label: "", back: undefined, on: undefined });
});
