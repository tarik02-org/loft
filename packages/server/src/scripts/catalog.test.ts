import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { findApi, toolMeant, toolsByName } from "./catalog.ts";

const tool = (name: string) =>
  Tool.make({ name, description: `Does ${name}`, input: Schema.Struct({}), run: () => Effect.succeed(name) });
const [dash, line, camel] = [tool("docs__get-item"), tool("docs__get_item"), tool("docs__listItems")];

it("gives each tool a name of its own that a script can write, in whatever order they come", () => {
  for (const all of [
    [dash, line, camel],
    [camel, line, dash],
  ]) {
    const named = toolsByName(all);
    expect(named.get("docs__get_item")).toBe(line);
    expect(named.get("docs__get_item_2")).toBe(dash);
    expect(named.size).toBe(3);
  }
  expect(findApi([dash, line], ["docs__get_item_2"])).toContain("Does docs__get-item");
});

it("finds a tool by a name that is written otherwise, and none where that could be two", () => {
  expect(toolMeant([dash, line, camel], "docs__list_items")).toBe(camel);
  expect(toolMeant([dash, line, camel], "docs__get-item")).toBe(dash);
  const [one, other] = [tool("docs__get_page"), tool("docs__getPage")];
  expect(toolMeant([one, other], "docs__getPage")).toBe(other);
  expect(toolMeant([one, other], "docs__GetPage")).toBeUndefined();
});
