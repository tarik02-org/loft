import { expect, it } from "vite-plus/test";

import { shownOf } from "./snippet.ts";

const REPLY = '<reply to="harbour-18" on="274">High water is at six.</reply>';

it("has no tag of an agent around what is found in its words", () => {
  expect(shownOf(REPLY, ["water", "six"])).toBe("High water is at six.");
});

it("has the tag where what somebody looks for stands in it", () => {
  expect(shownOf(REPLY, ["water", "harbour-18"])).toBe(REPLY);
});
