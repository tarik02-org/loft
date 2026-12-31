import * as JsonText from "@loft/utils/JsonText";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Predicate from "effect/Predicate";
import type * as Schema from "effect/Schema";

import type { JsonObject } from "../McpContent.ts";
import { cleanText } from "../untrusted.ts";

// Pieces of schemas, and what is said of them in words.

export type Raw = Schema.Json | undefined;

const MAX_WORDS = 300;

const TYPES: Readonly<Record<string, string>> = {
  string: "string",
  str: "string",
  text: "string",
  date: "string",
  datetime: "string",
  number: "number",
  float: "number",
  double: "number",
  decimal: "number",
  integer: "integer",
  int: "integer",
  long: "integer",
  boolean: "boolean",
  bool: "boolean",
  object: "object",
  dict: "object",
  map: "object",
  array: "array",
  list: "array",
  null: "null",
};

const OPEN_OBJECT: JsonObject = { type: "object", additionalProperties: true };
const SIMPLE: ReadonlyArray<JsonObject> = [{ type: "string" }, { type: "number" }, { type: "boolean" }, OPEN_OBJECT];
/** Any value. Google wants a type everywhere, and `items` in every list, so lists directly in lists are left out. */
export const ANY: JsonObject = { anyOf: [...SIMPLE, { type: "array", items: { anyOf: SIMPLE } }] };

/** Keywords that say what a value must be like in ways the subset has no words for. */
export const LEFT_OVER = [
  "not",
  "if",
  "then",
  "else",
  "dependentRequired",
  "dependentSchemas",
  "dependencies",
  "propertyNames",
  "contains",
  "minProperties",
  "maxProperties",
  "contentEncoding",
  "contentMediaType",
] as const;

export const isObject = (value: Raw): value is JsonObject => Predicate.isReadonlyObject(value);
// `Array.isArray` does not narrow lists that cannot be changed.
export const isList = (value: Raw): value is ReadonlyArray<Schema.Json> => Array.isArray(value);
export const listOf = (value: Raw): ReadonlyArray<Schema.Json> => (isList(value) ? value : []);
export const partsOf = (value: Raw): JsonObject => (isObject(value) ? value : {});
export const textsOf = (value: Raw): ReadonlyArray<string> => listOf(value).filter((one) => typeof one === "string");
export const has = (value: JsonObject, key: string): boolean => Object.hasOwn(value, key);

export const cut = (text: string): string => Excerpt.start(text, MAX_WORDS);
export const inWords = (value: Schema.Json): string => cleanText(cut(JsonText.of(value)));
export const sentences = (...parts: ReadonlyArray<string>): string =>
  parts
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .join(" ");

export const described = (node: JsonObject, words: string): JsonObject => {
  if (words === "") {
    return node;
  }
  const [first, ...rest] = listOf(node["anyOf"]);
  // Google refuses anything beside `anyOf`, so its first choice says what holds for all.
  if (isObject(first)) {
    return { anyOf: [described(first, words), ...rest] };
  }
  const own = typeof node["description"] === "string" ? node["description"] : "";
  return { ...node, description: sentences(words, own) };
};

const lettersOf = (text: string): string => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");

export const meaningOf = (raw: JsonObject, name = ""): string => {
  const { description, title } = raw;
  if (typeof description === "string" && description.trim() !== "") {
    return cleanText(description);
  }
  // Generators make a title of the name itself.
  return typeof title === "string" && lettersOf(title) !== lettersOf(name) ? cleanText(title) : "";
};

export const typeOf = (raw: JsonObject): string | undefined => {
  if (typeof raw["type"] === "string") {
    return TYPES[raw["type"].toLowerCase()];
  }
  const values = has(raw, "const") ? [raw["const"]] : listOf(raw["enum"]);
  const kinds = new Set(values.filter((value) => value !== null).map((value) => typeof value));
  const [kind] = kinds;
  if (kinds.size === 1 && (kind === "string" || kind === "number" || kind === "boolean")) {
    return kind;
  }
  const saidBy = (type: string, ...keys: ReadonlyArray<string>) =>
    keys.some((key) => has(raw, key)) ? type : undefined;
  return (
    saidBy("object", "properties", "additionalProperties", "patternProperties", "required") ??
    saidBy("array", "items", "prefixItems", "minItems", "maxItems") ??
    saidBy("string", "pattern", "minLength", "maxLength", "format") ??
    saidBy("number", "minimum", "maximum", "multipleOf")
  );
};

/** What both say. Where they differ on the same thing, it is narrowed if that is simple; else the later one counts. */
export const merged = (one: JsonObject, other: JsonObject): JsonObject => {
  const [properties, more] = [partsOf(one["properties"]), partsOf(other["properties"])];
  const shared = Object.entries(more).map(([name, value]): [string, Schema.Json] => [
    name,
    has(properties, name) ? { allOf: [properties[name] ?? {}, value] } : value,
  ]);
  const required = [...new Set([...textsOf(one["required"]), ...textsOf(other["required"])])];
  const [choices, others] = [one["enum"], other["enum"]];
  const [meaning, moreMeaning] = [one["description"], other["description"]];
  const lost = LEFT_OVER.filter((key) => has(one, key) && has(other, key)).map((key) => ({ [key]: one[key] ?? null }));
  return {
    ...one,
    ...other,
    ...(has(one, "properties") || has(other, "properties")
      ? { properties: Object.fromEntries([...Object.entries(properties), ...shared]) }
      : {}),
    ...(required.length > 0 ? { required } : {}),
    ...(isList(choices) && isList(others) ? { enum: choices.filter((value) => others.includes(value)) } : {}),
    ...(typeof meaning === "string" && typeof moreMeaning === "string" && meaning !== moreMeaning
      ? { description: sentences(meaning, moreMeaning) }
      : {}),
    ...(lost.length > 0 ? { also: [...listOf(one["also"]), ...lost] } : {}),
  };
};

export const without = (raw: JsonObject, ...keys: ReadonlyArray<string>): JsonObject =>
  Object.fromEntries(Object.entries(raw).filter(([key]) => !keys.includes(key)));

const numberIn = (raw: JsonObject, key: string): number | undefined => {
  const value = raw[key];
  // Generators write the ends of what a number can be, which says nothing.
  return typeof value === "number" && Math.abs(value) < Number.MAX_SAFE_INTEGER ? value : undefined;
};
export const limits = (raw: JsonObject, ...keys: ReadonlyArray<string>): JsonObject =>
  Object.fromEntries(
    keys.flatMap((key) => {
      const value = numberIn(raw, key);
      return value === undefined || value < 0 || !Number.isInteger(value) ? [] : [[key, value]];
    }),
  );

/** The least and the most. Older drafts say with a boolean that the end itself is left out. */
export const range = (raw: JsonObject, isInteger: boolean) => {
  const end = (key: "minimum" | "maximum", exclusive: "exclusiveMinimum" | "exclusiveMaximum", inwards: 1 | -1) => {
    const open = raw[exclusive] === true ? numberIn(raw, key) : numberIn(raw, exclusive);
    const closed = raw[exclusive] === true ? undefined : numberIn(raw, key);
    if (open === undefined) {
      return { limit: closed === undefined ? {} : { [key]: closed }, words: "" };
    }
    return isInteger && Number.isInteger(open)
      ? { limit: { [key]: open + inwards }, words: "" }
      : { limit: { [key]: open }, words: `${inwards === 1 ? "More" : "Less"} than ${open}.` };
  };
  const [least, most] = [end("minimum", "exclusiveMinimum", 1), end("maximum", "exclusiveMaximum", -1)];
  return { limit: { ...least.limit, ...most.limit }, words: sentences(least.words, most.words) };
};

/** What the keywords say that a model is only told. */
export const rulesOf = (raw: JsonObject): string => {
  const examples = has(raw, "example") ? [raw["example"] ?? null] : listOf(raw["examples"]);
  const said = (key: string, text: (value: Schema.Json) => string) => {
    const value = raw[key];
    return value === undefined || value === null ? "" : text(value);
  };
  const also: ReadonlyArray<Schema.Json> = [
    ...listOf(raw["also"]),
    ...LEFT_OVER.flatMap((key) => (has(raw, key) ? [{ [key]: raw[key] ?? null }] : [])),
  ];
  return sentences(
    said("format", (format) => (typeof format === "string" ? `Format: ${cleanText(cut(format))}.` : "")),
    said("pattern", (pattern) => (typeof pattern === "string" ? `Pattern: ${cleanText(cut(pattern))}` : "")),
    said("multipleOf", (step) => `A multiple of ${inWords(step)}.`),
    raw["uniqueItems"] === true ? "Without duplicates." : "",
    said("default", (value) => `Default: ${inWords(value)}.`),
    examples.length > 0 ? `Examples: ${cut(examples.slice(0, 5).map(inWords).join(", "))}.` : "",
    raw["deprecated"] === true ? "Deprecated." : "",
    ...also.map((rule) => `Must also fit the JSON Schema ${inWords(rule)}.`),
  );
};

const isTextEnum = (node: JsonObject): boolean => node["type"] === "string" && isList(node["enum"]);

/** One node for a value that may be any of these. */
export const eitherOf = (nodes: ReadonlyArray<JsonObject>): JsonObject | undefined => {
  const flat = nodes.flatMap((node) => {
    const inner = listOf(node["anyOf"]).filter(isObject);
    return inner.length > 0 ? inner : [node];
  });
  const texts = flat.filter(isTextEnum);
  const choices = [...new Set(texts.flatMap((node) => textsOf(node["enum"])))];
  const words = texts.flatMap((node) =>
    typeof node["description"] === "string" ? [`${textsOf(node["enum"]).join(", ")}: ${node["description"]}`] : [],
  );
  const all = [
    ...(choices.length === 0
      ? []
      : [described({ type: "string", enum: choices }, texts.length > 1 ? words.join("\n") : "")]),
    ...flat.filter((node) => !isTextEnum(node)),
  ];
  const [first, ...rest] = [
    ...new Map((texts.length > 1 ? all : flat).map((node) => [JsonText.of(node), node])).values(),
  ];
  return first === undefined || rest.length === 0 ? first : { anyOf: [first, ...rest] };
};
