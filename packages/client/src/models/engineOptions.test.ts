import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { fieldsOf, withOption } from "#/models/engineOptions.ts";

const fields = fieldsOf({
  options: {
    type: "object",
    properties: {
      retries: { type: "integer", minimum: 0, maximum: 20, title: "Retries" },
      maxBudgetUsd: { type: "number" },
      cache: { type: "string", enum: ["none", "long"] },
      isFast: { type: "boolean" },
      nested: { type: "object", properties: {} },
    },
  },
});
const named = (name: string) => {
  const field = fields.find((one) => one.name === name);
  if (field === undefined) {
    throw new Error(`No field ${name}`);
  }
  return field;
};

it("has a field for each option that a form can ask for", () => {
  expect(fields.map(({ name, type }) => [name, type])).toMatchObject([
    ["retries", { _tag: "Number", integer: true, least: 0, most: 20 }],
    ["maxBudgetUsd", { _tag: "Number", integer: false }],
    ["cache", { _tag: "Choice", several: false }],
    ["isFast", { _tag: "Boolean" }],
  ]);
  expect(named("retries").label).toBe("Retries");
  expect(named("maxBudgetUsd").label).toBe("Max budget usd");
});

const decodeOptions = Schema.decodeUnknownSync(Schema.JsonObject);

it("offers a choice by the words that the engine has for it", () => {
  const Options = Schema.Struct({
    prompt: Schema.optionalKey(
      Schema.Union([Schema.Literal("own").annotate({ title: "Its own" }), Schema.Literal("none")]).annotate({
        title: "Prompt",
      }),
    ),
  });
  expect(fieldsOf({ options: decodeOptions(Schema.toJsonSchemaDocument(Options).schema) })).toMatchObject([
    {
      name: "prompt",
      label: "Prompt",
      required: false,
      type: {
        _tag: "Choice",
        several: false,
        options: [
          { value: "own", label: "Its own" },
          { value: "none", label: "none" },
        ],
      },
    },
  ]);
});

it("keeps numbers as numbers, and leaves out what is empty", () => {
  const some = withOption({ nested: { kept: true } }, named("retries"), "5");
  expect(some).toEqual({ nested: { kept: true }, retries: 5 });
  expect(withOption(some, named("isFast"), "false")).toEqual({ ...some, isFast: false });
  expect(withOption(some, named("retries"), "")).toEqual({ nested: { kept: true } });
});
