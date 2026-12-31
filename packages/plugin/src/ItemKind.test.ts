import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { makeItemKind } from "./ItemKind.ts";

const TEA = makeItemKind({
  plugin: "kitchen",
  name: "tea",
  version: 3,
  data: Schema.Struct({ cups: Schema.Int }),
  text: ({ cups }) => `Tea for ${cups}`,
  // The first version had a number alone, the second an object with another name.
  older: (data, version) =>
    version === 1
      ? { cups: data }
      : typeof data === "object" && data !== null && "mugs" in data
        ? { cups: data["mugs"] }
        : data,
});
const read = (version: number, data: Schema.Json) => Option.getOrUndefined(TEA.read({ version, data }));

it("makes an item that says in plain words what it is", () => {
  expect(TEA.make({ cups: 2 })).toEqual({
    _tag: "Plugin",
    kind: "kitchen/tea",
    version: 3,
    data: { cups: 2 },
    text: "Tea for 2",
  });
});

it("reads data of its version and of older ones, and nothing that it cannot know", () => {
  expect([read(3, { cups: 2 }), read(2, { mugs: 3 }), read(1, 4)]).toEqual([{ cups: 2 }, { cups: 3 }, { cups: 4 }]);
  expect([read(4, { cups: 2 }), read(3, { cups: "two" }), read(3, null), read(1, null)]).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});
