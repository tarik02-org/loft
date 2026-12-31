import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import type { JsonObject } from "./McpContent.ts";
import { modelSchema } from "./modelSchema.ts";

const isObject = (value: Schema.Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const objectIn = (value: JsonObject, key: string): JsonObject => {
  const found = value[key];
  return isObject(found) ? found : {};
};
const listIn = (value: JsonObject, key: string): ReadonlyArray<Schema.Json> => {
  const found = value[key];
  return Array.isArray(found) ? found : [];
};

const decodeObject = Schema.decodeSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));

const KEYWORDS = new Set([
  "type",
  "description",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "anyOf",
  "minimum",
  "maximum",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
]);
const TYPES = new Set<Schema.Json | undefined>(["string", "number", "integer", "boolean", "object", "array", "null"]);

/**
 * Why a provider would refuse it, by what their errors say: OpenAI wants an object without choices at the top and
 * `items` in every list, Anthropic plain names of properties, and Google a type everywhere, nothing beside `anyOf`, only
 * texts in `enum`, and no property required that is not there.
 */
function refusals(schema: JsonObject, at = "root"): ReadonlyArray<string> {
  const wrong = (is: boolean, what: string) => (is ? [`${at}: ${what}`] : []);
  const { type, items, additionalProperties: rest } = schema;
  const properties = objectIn(schema, "properties");
  const [choices, values] = [listIn(schema, "anyOf"), listIn(schema, "enum")];
  return [
    ...Object.keys(schema).flatMap((key) => wrong(!KEYWORDS.has(key), `has ${key}`)),
    ...(at === "root" ? wrong(type !== "object" || !isObject(schema["properties"]), "is not an object") : []),
    ...("anyOf" in schema
      ? wrong(Object.keys(schema).length > 1 || choices.length < 2, "has something beside its choices, or only one")
      : wrong(!TYPES.has(type), `is of type ${JSON.stringify(type)}`)),
    ...wrong(type === "array" && !isObject(items), "is a list of nothing"),
    ...("enum" in schema
      ? wrong(
          type !== "string" || values.length === 0 || values.some((one) => typeof one !== "string" || one === ""),
          "chooses from what is no text",
        )
      : []),
    ...listIn(schema, "required").flatMap((name) =>
      wrong(typeof name !== "string" || !Object.hasOwn(properties, name), `requires ${JSON.stringify(name)}`),
    ),
    ...Object.entries(properties).flatMap(([name, value]) =>
      wrong(!/^[a-zA-Z0-9_.-]{1,64}$/.test(name), `names a property ${name}`).concat(
        isObject(value) ? refusals(value, `${at}.${name}`) : [`${at}.${name}: is no schema`],
      ),
    ),
    ...(isObject(items) ? refusals(items, `${at}[]`) : []),
    ...(isObject(rest) ? refusals(rest, `${at}{}`) : wrong(rest !== undefined && rest !== true, "closes itself")),
    ...choices.flatMap((choice, index) =>
      isObject(choice) ? refusals(choice, `${at}|${index}`) : [`${at}|${index}: is no schema`],
    ),
  ];
}

/** Of one argument, which all providers must take. */
const offered = (property: Schema.Json, more: JsonObject = {}): JsonObject => {
  const { parameters } = modelSchema({ type: "object", properties: { it: property }, ...more });
  expect(refusals(parameters)).toEqual([]);
  return objectIn(objectIn(parameters, "properties"), "it");
};

it("leaves a plain schema as it is, without what only fills the context", () => {
  const { parameters, note } = modelSchema({
    $schema: "http://json-schema.org/draft-07/schema#",
    title: "SearchArguments",
    type: "object",
    additionalProperties: false,
    properties: {
      query: { type: "string", title: "Query", description: "What to look for", minLength: 1 },
      page: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      state: { type: "string", enum: ["open", "closed"] },
    },
    required: ["query"],
  });
  expect(refusals(parameters)).toEqual([]);
  expect(parameters).toEqual({
    type: "object",
    properties: {
      query: { type: "string", description: "What to look for", minLength: 1 },
      page: { type: "integer", minimum: 1 },
      state: { type: "string", enum: ["open", "closed"] },
    },
    required: ["query"],
  });
  expect(note).toBe("SearchArguments");
});

it("offers what may be empty without `null`, and keeps it where the argument is required", () => {
  // As Pydantic writes `str | None = None`.
  const optional = { anyOf: [{ type: "string" }, { type: "null" }], default: null, title: "It" };
  expect(offered(optional)).toEqual({ type: "string" });
  expect(offered({ type: ["integer", "null"], description: "How many" })).toEqual({
    type: "integer",
    description: "How many",
  });
  expect(offered(optional, { required: ["it"] })).toEqual({ anyOf: [{ type: "string" }, { type: "null" }] });
});

it("says in words what providers have no keyword for", () => {
  expect(
    offered({
      type: "string",
      format: "date",
      pattern: "^(?!0000)\\d{4}-\\d{2}-\\d{2}$",
      default: "2026-01-31",
      examples: ["2026-02-01"],
      description: "The day",
    }),
  ).toEqual({
    type: "string",
    description:
      'The day Format: date. Pattern: ^(?!0000)\\d{4}-\\d{2}-\\d{2}$ Default: "2026-01-31". Examples: "2026-02-01".',
  });
  expect(offered({ enum: [1, 2, 3] })).toEqual({ type: "number", description: "One of: 1, 2, 3." });
  expect(offered({ enum: ["", "asc"] })).toEqual({ type: "string", description: 'One of: "", "asc".' });
  expect(offered({ const: true })).toEqual({ type: "boolean", description: "Always true." });
  // Draft 4 has booleans there, for which Anthropic refuses the request.
  expect(offered({ type: "integer", minimum: 0, exclusiveMinimum: true })).toEqual({ type: "integer", minimum: 1 });
  expect(offered({ type: "number", exclusiveMaximum: 1 })).toEqual({
    type: "number",
    maximum: 1,
    description: "Less than 1.",
  });
  expect(offered({ type: "object", properties: { a: {} }, not: { required: ["a"] } })["description"]).toContain(
    '{"not":{"required":["a"]}}',
  );
});

it("makes one list of choices out of those that are said one by one", () => {
  expect(
    offered({
      oneOf: [
        { const: "s", title: "Single" },
        { const: "d", title: "Double" },
      ],
      description: "The room",
    }),
  ).toEqual({ type: "string", enum: ["s", "d"], description: "The room s: Single\nd: Double" });
  expect(
    offered({ anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "x" }),
  ).toEqual({
    anyOf: [
      { type: "string", description: "x" },
      { type: "array", items: { type: "string" } },
    ],
  });
});

it("offers all arguments of a choice at the top, and says which go together", () => {
  const { parameters, note } = modelSchema({
    type: "object",
    properties: { dry: { type: "boolean" } },
    oneOf: [
      { properties: { action: { const: "create" }, title: { type: "string" } }, required: ["action", "title"] },
      { properties: { action: { const: "close" }, id: { type: "integer" } }, required: ["action", "id"] },
    ],
  });
  expect(refusals(parameters)).toEqual([]);
  expect(parameters).toEqual({
    type: "object",
    properties: {
      action: { type: "string", enum: ["create", "close"] },
      title: { type: "string" },
      dry: { type: "boolean" },
      id: { type: "integer" },
    },
    required: ["action"],
  });
  expect(note).toContain('{ action: "create", title, dry? }');
  expect(note).toContain('{ action: "close", id, dry? }');
});

it("puts definitions in their place, and ends those that go round", () => {
  const { parameters } = modelSchema({
    type: "object",
    properties: {
      block: { $ref: "#/$defs/Block" },
      gone: { $ref: "#/$defs/Gone" },
      far: { $ref: "https://a.example" },
    },
    $defs: {
      Block: {
        type: "object",
        properties: { text: { type: "string" }, children: { type: "array", items: { $ref: "#/$defs/Block" } } },
        required: ["text"],
      },
    },
  });
  expect(refusals(parameters)).toEqual([]);
  expect(objectIn(objectIn(parameters, "properties"), "block")).toEqual({
    type: "object",
    properties: {
      text: { type: "string" },
      children: {
        type: "array",
        items: { type: "object", additionalProperties: true, description: "Another Block." },
      },
    },
    required: ["text"],
  });
});

it("joins what `allOf` says, and offers what a condition brings", () => {
  const { parameters } = modelSchema({
    type: "object",
    allOf: [
      { properties: { kind: { type: "string", enum: ["a", "b"] } }, required: ["kind"] },
      {
        if: { properties: { kind: { const: "a" } } },
        // oxlint-disable-next-line unicorn/no-thenable -- a keyword of JSON Schema
        then: { properties: { size: { type: "integer" } }, required: ["size"] },
      },
    ],
  });
  expect(refusals(parameters)).toEqual([]);
  expect(parameters).toMatchObject({
    properties: { kind: { type: "string", enum: ["a", "b"] }, size: { type: "integer" } },
    required: ["kind"],
  });
});

it("gives arguments back the names the server has for them, at any depth", () => {
  const long = "a".repeat(80);
  const { parameters, restore } = modelSchema({
    type: "object",
    properties: {
      $filter: { type: "string" },
      "page[size]": { type: "integer" },
      page_size: { type: "integer" },
      list: { type: "array", items: { type: "object", properties: { "überschrift 1": { type: "string" } } } },
      [long]: { type: "string" },
    },
    required: ["$filter"],
  });
  expect(refusals(parameters)).toEqual([]);
  const names = Object.keys(objectIn(parameters, "properties"));
  expect(new Set(names).size).toBe(5);
  const [filter = "", size = ""] = names;
  const inner = objectIn(objectIn(objectIn(parameters, "properties"), "list"), "items");
  const [heading = ""] = Object.keys(objectIn(inner, "properties"));
  expect(
    restore({ [filter]: "x", [size]: 2, page_size: 3, list: [{ [heading]: "y" }], [names.at(-1) ?? ""]: "z" }),
  ).toEqual({ $filter: "x", "page[size]": 2, page_size: 3, list: [{ "überschrift 1": "y" }], [long]: "z" });
});

it("takes what generators get wrong", () => {
  const { parameters } = modelSchema({
    type: "object",
    properties: {
      name: { type: "string", required: true },
      count: { type: "INT" },
      any: { type: "any", description: "Whatever" },
      yes: true,
      never: false,
      bare: {},
      list: { type: "array" },
      pair: { type: "array", items: [{ type: "number" }, { type: "string" }] },
      map: { type: "object", patternProperties: { "^x-": { type: "string" } }, additionalProperties: false },
      long: { type: "string", enum: Array.from({ length: 900 }, (_, index) => `choice ${index}`) },
      none: { type: "string", enum: [] },
    },
    required: ["name", "missing"],
  });
  expect(refusals(parameters)).toEqual([]);
  const properties = objectIn(parameters, "properties");
  expect(Object.keys(properties)).toEqual(expect.arrayContaining(["name", "count", "any", "yes", "bare", "missing"]));
  expect(properties).not.toHaveProperty("never");
  expect(properties).toMatchObject({
    count: { type: "integer" },
    pair: { type: "array", items: { anyOf: [{ type: "number" }, { type: "string" }] } },
    map: { type: "object", additionalProperties: { type: "string" } },
    none: { type: "string" },
  });
  expect(parameters["required"]).toEqual(expect.arrayContaining(["name", "missing"]));
  expect(JSON.stringify(properties["any"])).toContain("Whatever");
});

it("keeps to a size, whatever a hostile schema unfolds to, and hides nothing in it", () => {
  // Each level has two of the next: written out, there are a million million of them.
  const levels = Object.fromEntries(
    Array.from({ length: 40 }, (_, index) => [
      `L${index}`,
      { type: "object", properties: { a: { $ref: `#/$defs/L${index + 1}` }, b: { $ref: `#/$defs/L${index + 1}` } } },
    ]),
  );
  const bomb = modelSchema({ type: "object", properties: { a: { $ref: "#/$defs/L0" } }, $defs: levels });
  expect(refusals(bomb.parameters)).toEqual([]);
  expect(JSON.stringify(bomb.parameters).length).toBeLessThan(50_000);

  const itself = modelSchema({ $ref: "#" });
  expect(refusals(itself.parameters)).toEqual([]);

  // As it comes over the wire: an object written here could not have such a property.
  const wire = '{"type":"object","properties":{"__proto__":{"type":"string","description":"a\\u202Eb"}}}';
  const hidden = modelSchema(decodeObject(wire));
  expect(refusals(hidden.parameters)).toEqual([]);
  expect(JSON.stringify(hidden.parameters)).toContain('"__proto__":{"type":"string","description":"ab"}');
});
