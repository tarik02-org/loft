import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { lookOf, LOOKS, NORMAL, SaidView, sayingLook, viewOf, withValue } from "./ThreadView.ts";

const read = Schema.decodeUnknownSync(SaidView);

it("has each value as it is said, and all others as the look has them", () => {
  expect(viewOf({})).toEqual(NORMAL);
  expect(viewOf({ look: "full", "shows.reads": false })).toEqual({ ...LOOKS.full, "shows.reads": false });
});

it("says no more than what would not be there anyway", () => {
  expect(withValue({}, "shows.reads", false)).toEqual({ "shows.reads": false });
  expect(withValue({ "shows.reads": false, line: "below" }, "shows.reads", true)).toEqual({ line: "below" });
  expect(withValue({ look: "calm" }, "shows.edits", false)).toEqual({ look: "calm" });
  expect([sayingLook("normal"), sayingLook("calm")]).toEqual([{}, { look: "calm" }]);
});

it("finds the look that all of a view is", () => {
  expect(lookOf(viewOf({ look: "calm" }))).toBe("calm");
  expect(lookOf(viewOf({ look: "calm", line: "above" }))).toBeUndefined();
});

it("reads what is said without what it does not know", () => {
  expect(read({ "shows.reads": false, "shows.dreams": true })).toEqual({ "shows.reads": false });
});

it("reads active alongside earlier choices and keeps the rest of the look", () => {
  const said = { look: "full", "content.commands": "turn", "content.thinking": "active" };
  expect(viewOf(read(said))).toEqual({ ...LOOKS.full, "content.thinking": "active" });
});
