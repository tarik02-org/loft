import { expect, it } from "vite-plus/test";

import { argumentFields, argumentsFrom } from "#/waking/eventArguments.ts";

const schema = {
  type: "object",
  properties: {
    repository: { type: "string", title: "Repository", description: "owner/name" },
    state: { type: "string", enum: ["open", "merged"] },
    least: { type: "integer" },
    drafts: { type: "boolean" },
    all: { type: "boolean" },
  },
  required: ["repository", "all"],
};

it("asks for simple arguments in a form, and leaves others to be written", () => {
  expect(argumentFields(schema)).toMatchObject([
    { name: "repository", label: "Repository", description: "owner/name", required: true, type: { _tag: "Text" } },
    { name: "state", required: false, type: { _tag: "Choice", several: false } },
    { name: "least", type: { _tag: "Number", integer: true } },
    // It can also be left out.
    { name: "drafts", type: { _tag: "Choice" } },
    { name: "all", type: { _tag: "Boolean" } },
  ]);
  expect(argumentFields({ type: "object" })).toEqual([]);
  expect(argumentFields({ properties: { labels: { type: "array", items: { type: "string" } } } })).toBeUndefined();
  expect(argumentFields({ properties: { any: {} } })).toBeUndefined();
});

it("gives the event the types it asks for", () => {
  expect(argumentsFrom(schema, { repository: "yes", least: 2, drafts: "no", all: true })).toEqual({
    repository: "yes",
    least: 2,
    drafts: false,
    all: true,
  });
});
