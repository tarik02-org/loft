import { expect, it } from "vite-plus/test";

import { readForm } from "./formFields.ts";
import { limitOf, problemWithValue } from "./Request.ts";
import type { FormField } from "./Request.ts";

const typeOf = (property: object): FormField["type"] | undefined =>
  readForm({ properties: { one: property } }).fields[0]?.type;
const choice = (...options: ReadonlyArray<readonly [string, string]>) => ({
  _tag: "Choice",
  options: options.map(([value, label]) => ({ value, label })),
});

it("reads each kind of field that a form can ask for", () => {
  expect(typeOf({ type: "string" })).toEqual({ _tag: "Text" });
  expect(typeOf({ type: "string", format: "email" })).toEqual({ _tag: "Text", format: "email" });
  expect(typeOf({ type: "integer" })).toEqual({ _tag: "Number", integer: true });
  expect(typeOf({ type: "number" })).toEqual({ _tag: "Number", integer: false });
  expect(typeOf({ type: "boolean" })).toEqual({ _tag: "Boolean" });
  const words = { ...choice(["a", "a"], ["b", "b"]), several: false };
  expect(typeOf({ type: "string", enum: ["a", "b"] })).toEqual(words);
  const titled = { ...choice(["a", "One"], ["b", "Two"]), several: false };
  expect(typeOf({ type: "string", enum: ["a", "b"], enumNames: ["One", "Two"] })).toEqual(titled);
  const options = [
    { const: "a", title: "One" },
    { const: "b", title: "Two" },
  ];
  expect(typeOf({ type: "string", oneOf: options })).toEqual(titled);
  expect(typeOf({ type: "array", items: { type: "string", enum: ["a", "b"] } })).toEqual({ ...words, several: true });
  expect(typeOf({ type: "array", items: { anyOf: options } })).toEqual({ ...titled, several: true });
});

it("says of which properties it knows nothing, and reads the others", () => {
  const { fields, unknown } = readForm({
    properties: {
      labels: { type: "array", items: { type: "string" } },
      any: {},
      nested: { type: "object", properties: {} },
      name: { type: "string", title: "Name", description: "Yours", default: "Ann" },
    },
    required: ["name", "any"],
  });
  expect(unknown).toEqual(["labels", "any", "nested"]);
  expect(fields).toEqual([
    { name: "name", label: "Name", description: "Yours", required: true, type: { _tag: "Text" }, default: "Ann" },
  ]);
  expect(readForm({ type: "object" })).toEqual({ fields: [], unknown: [] });
  // Nobody is to think that there is nothing to say.
  expect(readForm({ properties: ["name"] }).unknown).toHaveLength(1);
});

it("passes all texts of others through who asked, and names what has no title as they say", () => {
  const schema = { properties: { oneWord: { type: "string", description: "d", enum: ["a"] } } };
  const texts = { line: (text: string) => `<${text}>`, text: (text: string) => `[${text}]` };
  expect(readForm(schema, { ...texts, named: (name) => name.toUpperCase() }).fields).toEqual([
    {
      name: "oneWord",
      label: "<ONEWORD>",
      description: "[d]",
      required: false,
      type: { _tag: "Choice", options: [{ value: "a", label: "<a>" }], several: false },
    },
  ]);
});

it("holds an answer to its limits, and says them in words", () => {
  const cases = [
    [{ type: "string", minLength: 2, maxLength: 3 }, "From 2 to 3 characters.", ["ab", "👩👩👩"], ["a", "abcd"]],
    [{ type: "integer", minimum: 1 }, "At least 1.", [1, 9], [0]],
    [{ type: "number", maximum: 0.5 }, "At most 0.5.", [-1, 0.5], [0.6]],
    [
      { type: "array", items: { enum: ["a", "b", "c"] }, minItems: 1, maxItems: 2 },
      "From 1 to 2 choices.",
      [["a"], ["a", "c"]],
      [["a", "b", "c"]],
    ],
    [{ type: "string" }, undefined, ["any"], []],
  ] as const;
  for (const [property, says, fitting, others] of cases) {
    const [field] = readForm({ properties: { one: property } }).fields;
    if (field === undefined) {
      throw new Error("There is no field");
    }
    expect(limitOf(field.type)).toBe(says);
    expect(fitting.map((value) => problemWithValue(field, value))).toEqual(fitting.map(() => undefined));
    expect(others.map((value) => problemWithValue(field, value))).toEqual(others.map(() => says));
  }
});
