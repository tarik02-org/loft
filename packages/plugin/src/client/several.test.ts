import { expect, it } from "vite-plus/test";

import { NONE_CHOSEN, pulled, reachedTo, stillShown, turned } from "./several.ts";

const SHOWN = ["a", "b", "c", "d", "e"];
const none: Parameters<typeof turned<string>>[0] = NONE_CHOSEN;

it("chooses a range from the one that was chosen last, up or down, and leaves what was chosen before", () => {
  const start = turned(turned(none, "a"), "d");
  const up = reachedTo(start, SHOWN, "b");
  expect([...up.ids].toSorted()).toEqual(["a", "b", "c", "d"]);
  expect([...reachedTo(up, SHOWN, "e").ids].toSorted()).toEqual(["a", "d", "e"]);
  expect([...reachedTo(none, SHOWN, "c").ids]).toEqual(["c"]);
});

it("lets go of what is not shown any more, for good", () => {
  const start = reachedTo(turned(none, "b"), SHOWN, "d");
  const narrowed = stillShown(start, ["a", "b", "e"]);
  expect([...narrowed.ids]).toEqual(["b"]);
  expect([...stillShown(narrowed, SHOWN).ids]).toEqual(["b"]);
  // Its beginning is gone, so the next one begins anew.
  expect([...reachedTo(stillShown(turned(none, "c"), ["a", "b"]), ["a", "b"], "b").ids]).toEqual(["b"]);
});

it("takes what a pull passes, or leaves it out from a chosen one, and nothing it went back from", () => {
  const start = turned(none, "e");
  const far = pulled(start, SHOWN, { from: "a", to: "c" });
  expect([...far.ids].toSorted()).toEqual(["a", "b", "c", "e"]);
  expect([...pulled(far, SHOWN, { from: "a", to: "b" }).ids].toSorted()).toEqual(["a", "b", "e"]);
  const all = reachedTo(turned(none, "a"), SHOWN, "e");
  expect([...pulled(all, SHOWN, { from: "d", to: "b" }).ids]).toEqual(["a", "e"]);
});
