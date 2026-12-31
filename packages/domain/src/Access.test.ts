import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { matches, PluginActionKind } from "./Access.ts";

const isKind = Schema.is(PluginActionKind);

it("takes a star for any text, and nothing else for a pattern", () => {
  expect(["a*b*c", "a*", "*c", "abc", "a*bc", "*"].map((pattern) => matches(pattern, "abc"))).not.toContain(false);
  expect(["a*bb*c", "ab", "a.c", "abc*c", "b*", "ABC"].map((pattern) => matches(pattern, "abc"))).not.toContain(true);
});

it("takes what plugins do by the name of the plugin, and not in the name of Loft", () => {
  expect(["shelf.drop", "tool.call", "shelf", "Shelf.drop", "shelf.drop.all"].map(isKind)).toEqual([
    true,
    false,
    false,
    false,
    false,
  ]);
});
