import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { decodeView, keyOf } from "./viewValues.ts";

it("keeps names apart, whatever is in them", () => {
  const paths = [
    ["a", "b", "c"],
    ["a/b", "c"],
    ["a", "b/c"],
    ["a%2Fb", "c"],
    ["a b", "c"],
    ["ü", "\ud800"],
  ];
  expect(new Set(paths.map(keyOf)).size).toBe(paths.length);
  expect(keyOf(["scroll"])).toBe("scroll");
});

it("is as at first when what was kept is nothing it knows", () => {
  const Tab = Schema.Literals(["summary", "code"]);
  expect(decodeView(Tab, "code", "summary")).toBe("code");
  expect(decodeView(Tab, "commits", "summary")).toBe("summary");
  expect(decodeView(Tab, { tab: "code" }, "summary")).toBe("summary");
  expect(decodeView(Tab, undefined, "summary")).toBe("summary");
  expect(decodeView(Schema.NullOr(Tab), null, "code")).toBeNull();
});
