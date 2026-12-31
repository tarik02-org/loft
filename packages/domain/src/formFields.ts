import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { FormField } from "./Request.ts";

const Titled = Schema.Array(Schema.Struct({ const: Schema.String, title: Schema.String }));
const Words = Schema.Array(Schema.String);
/** A choice as Effect says one whose words have titles. */
const TitledWords = Schema.Array(
  Schema.Struct({
    type: Schema.Literal("string"),
    enum: Schema.Tuple([Schema.String]),
    title: Schema.optionalKey(Schema.String),
  }),
);
const said = {
  title: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  default: Schema.optionalKey(Schema.Json),
};
const Limit = Schema.optionalKey(Schema.Finite);
const FORMATS = ["email", "uri", "date", "date-time"] as const;

/** What a form can ask for, of all that a JSON Schema can say of a property. */
const Property = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("string"),
    ...said,
    enum: Schema.optionalKey(Words),
    /** What those are called, in the order that they have. */
    enumNames: Schema.optionalKey(Words),
    oneOf: Schema.optionalKey(Titled),
    format: Schema.optionalKey(Schema.String),
    minLength: Limit,
    maxLength: Limit,
  }),
  Schema.Struct({ ...said, anyOf: TitledWords }),
  Schema.Struct({ type: Schema.Literals(["number", "integer"]), ...said, minimum: Limit, maximum: Limit }),
  Schema.Struct({ type: Schema.Literal("boolean"), ...said }),
  Schema.Struct({
    type: Schema.Literal("array"),
    ...said,
    items: Schema.Union([Schema.Struct({ enum: Words }), Schema.Struct({ anyOf: Titled })]),
    minItems: Limit,
    maxItems: Limit,
  }),
]);
type Property = typeof Property.Type;
const decodeProperty = Schema.decodeUnknownOption(Property);
const decodeObject = Schema.decodeUnknownOption(
  Schema.Struct({
    properties: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    required: Schema.optionalKey(Words),
  }),
);

interface Reading {
  /** What becomes of a title, and of a longer text, which may be a stranger's. */
  readonly line?: (text: string) => string;
  readonly text?: (text: string) => string;
  /** What a property without a title is called. */
  readonly named?: (name: string) => string;
}

const same = (text: string): string => text;
const limits = (least: number | undefined, most: number | undefined) => ({
  ...(least === undefined ? {} : { least }),
  ...(most === undefined ? {} : { most }),
});

const typeOf = (property: Property, line: (text: string) => string): FormField["type"] => {
  const labeled = (options: typeof Titled.Type) =>
    options.map(({ const: value, title }) => ({ value, label: line(title) }));
  const words = (all: typeof Words.Type, names: typeof Words.Type = []) =>
    labeled(all.map((value, index) => ({ const: value, title: names[index] ?? value })));
  if ("anyOf" in property) {
    const options = property.anyOf.map(({ enum: [value], title = value }) => ({ const: value, title }));
    return { _tag: "Choice", options: labeled(options), several: false };
  }
  switch (property.type) {
    case "boolean":
      return { _tag: "Boolean" };
    case "number":
    case "integer":
      return {
        _tag: "Number",
        integer: property.type === "integer",
        ...limits(property.minimum, property.maximum),
      };
    case "array":
      return {
        _tag: "Choice",
        options: "anyOf" in property.items ? labeled(property.items.anyOf) : words(property.items.enum),
        several: true,
        ...limits(property.minItems, property.maxItems),
      };
    case "string": {
      if (property.oneOf !== undefined) {
        return { _tag: "Choice", options: labeled(property.oneOf), several: false };
      }
      if (property.enum !== undefined) {
        return { _tag: "Choice", options: words(property.enum, property.enumNames), several: false };
      }
      const format = FORMATS.find((one) => one === property.format);
      return {
        _tag: "Text",
        ...(format === undefined ? {} : { format }),
        ...limits(property.minLength, property.maxLength),
      };
    }
  }
};

/** The fields of a form out of the JSON Schema of an object, and the names of what no form can ask for. */
export function readForm(
  schema: unknown,
  { line = same, text = same, named = same }: Reading = {},
): { readonly fields: ReadonlyArray<FormField>; readonly unknown: ReadonlyArray<string> } {
  const known = Option.getOrUndefined(decodeObject(schema));
  if (known === undefined) {
    return { fields: [], unknown: ["properties"] };
  }
  const { properties = {}, required = [] } = known;
  const fields: Array<FormField> = [];
  const unknown: Array<string> = [];
  for (const [name, given] of Object.entries(properties)) {
    const property = Option.getOrUndefined(decodeProperty(given));
    if (property === undefined) {
      unknown.push(name);
      continue;
    }
    const { title = named(name), description } = property;
    fields.push({
      name,
      label: line(title),
      ...(description === undefined ? {} : { description: text(description) }),
      required: required.includes(name),
      type: typeOf(property, line),
      ...(property.default === undefined ? {} : { default: property.default }),
    });
  }
  return { fields, unknown };
}
