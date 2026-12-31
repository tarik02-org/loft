import type * as Schema from "effect/Schema";

import type { JsonObject } from "../McpContent.ts";

import {
  ANY,
  LEFT_OVER,
  isObject,
  isList,
  listOf,
  partsOf,
  textsOf,
  has,
  cut,
  inWords,
  sentences,
  described,
  meaningOf,
  typeOf,
  without,
  limits,
  range,
  rulesOf,
  eitherOf,
} from "./words.ts";
import type { Raw } from "./words.ts";
import type { Names } from "./names.ts";
import { variantsOf } from "./resolving.ts";
import type { Resolver } from "./resolving.ts";

interface Part {
  /** None if no value fits. */
  readonly node: JsonObject | undefined;
  readonly isNullable: boolean;
}

const MAX_DEPTH = 10;
/** OpenAI takes 1000 for all of a request, and long ones say more in words. */
const MAX_CHOICES = 250;

const NULL: JsonObject = { type: "null" };
/** Where `null` cannot be left out. */
export const withNull = ({ node, isNullable }: Part): JsonObject | undefined =>
  node === undefined ? (isNullable ? NULL : undefined) : isNullable ? eitherOf([node, NULL]) : node;

/** Says each part of a schema in what all providers take. */
export const makeFields = ({ resolved, isSpent }: Resolver, { plainName }: Names) => {
  const convert = (given: Raw, depth: number, before: ReadonlyArray<string>, name = ""): Part => {
    if (given === false) {
      return { node: undefined, isNullable: false };
    }
    const { raw, seen } = resolved(partsOf(given), before);
    const words = sentences(meaningOf(raw, name));
    if (isSpent() || depth > MAX_DEPTH) {
      return { node: described(ANY, words), isNullable: false };
    }
    const variants = variantsOf(raw);
    if (variants !== undefined && variants.length > 0) {
      const parts = variants.map((variant) => convert(variant, depth + 1, seen));
      const node = eitherOf(parts.flatMap((part) => (part.node === undefined ? [] : [part.node])));
      return {
        node:
          node === undefined
            ? undefined
            : described(
                node,
                sentences(words, rulesOf(without(raw, ...LEFT_OVER, "also", "pattern", "format", "multipleOf"))),
              ),
        isNullable: raw["nullable"] === true || parts.some((part) => part.isNullable),
      };
    }
    const type = typeOf(raw);
    const values = has(raw, "const") ? [raw["const"] ?? null] : raw["enum"];
    const isNullable = raw["nullable"] === true || type === "null" || (isList(values) && values.includes(null));
    if (type === "null") {
      return { node: undefined, isNullable };
    }
    const { node, words: rules } = ofType(raw, type, depth, seen);
    const choices = isList(values) ? values.filter((value) => value !== null) : [];
    if (choices.length === 0) {
      return { node: described(node, sentences(words, rules, rulesOf(raw))), isNullable };
    }
    const texts = choices.filter((value) => typeof value === "string" && value !== "");
    const isPlain = type === "string" && texts.length === choices.length && choices.length <= MAX_CHOICES;
    const [only] = choices;
    // Google takes only texts that are not empty in `enum`.
    return {
      node: isPlain
        ? described({ type: "string", enum: [...new Set(texts)] }, sentences(words, rulesOf(raw)))
        : described(
            node,
            sentences(
              words,
              choices.length === 1 && only !== undefined
                ? `Always ${inWords(only)}.`
                : `One of: ${cut(choices.map(inWords).join(", "))}.`,
              rules,
              rulesOf(raw),
            ),
          ),
      isNullable,
    };
  };

  const ofType = (
    raw: JsonObject,
    type: string | undefined,
    depth: number,
    seen: ReadonlyArray<string>,
  ): { readonly node: JsonObject; readonly words: string } => {
    switch (type) {
      case "string":
        return { node: { type, ...limits(raw, "minLength", "maxLength") }, words: "" };
      case "number":
      case "integer": {
        const { limit, words } = range(raw, type === "integer");
        return { node: { type, ...limit }, words };
      }
      case "boolean":
        return { node: { type }, words: "" };
      case "array": {
        const tuple = isList(raw["prefixItems"]) ? raw["prefixItems"] : listOf(raw["items"]);
        const parts = tuple.map((item) => withNull(convert(item, depth + 1, seen)));
        const items =
          tuple.length > 0
            ? eitherOf(parts.filter((part) => part !== undefined))
            : withNull(convert(raw["items"] ?? {}, depth + 1, seen));
        return {
          node: { type, items: items ?? ANY, ...limits(raw, "minItems", "maxItems") },
          words: tuple.length > 0 ? `Its items, in this order: ${inWords(tuple)}.` : "",
        };
      }
      case "object": {
        const { properties, required } = propertiesOf(raw, depth, seen);
        const byPattern = Object.entries(partsOf(raw["patternProperties"]));
        const rest =
          isObject(raw["additionalProperties"]) || byPattern.length === 0
            ? raw["additionalProperties"]
            : { anyOf: byPattern.map(([, value]) => value) };
        const isMap = isObject(rest) && Object.keys(rest).length > 0;
        const isEmpty = Object.keys(properties).length === 0;
        const values = isMap ? withNull(convert(rest, depth + 1, seen)) : undefined;
        return {
          node: {
            type,
            ...(isEmpty ? {} : { properties }),
            ...(required.length === 0 ? {} : { required }),
            ...(values !== undefined && values["anyOf"] !== ANY["anyOf"]
              ? { additionalProperties: values }
              : isEmpty
                ? { additionalProperties: true }
                : {}),
          },
          words:
            byPattern.length > 0 ? `Names of its fields: ${cut(byPattern.map(([name]) => name).join(" or "))}` : "",
        };
      }
      case undefined:
      default:
        return { node: ANY, words: "" };
    }
  };

  const propertiesOf = (raw: JsonObject, depth: number, seen: ReadonlyArray<string>) => {
    const own = partsOf(raw["properties"]);
    const conditional = [raw["then"], raw["else"], ...Object.values(partsOf(raw["dependentSchemas"]))];
    const wanted = new Set(textsOf(raw["required"]));
    const all = new Map<string, Schema.Json>([
      // Required without a word of what it is.
      ...[...wanted].map((name): [string, Schema.Json] => [name, {}]),
      ...conditional.flatMap((part) => Object.entries(partsOf(partsOf(part)["properties"]))),
      ...Object.entries(own),
    ]);
    const entries = [...all].flatMap(([name, value]) => {
      const part = convert(value, depth + 1, seen, name);
      const isRequired = wanted.has(name) || (isObject(value) && value["required"] === true);
      // A model leaves out what it does not need, so only a required one has to say `null`.
      const node = isRequired || part.node === undefined ? withNull(part) : part.node;
      return node === undefined ? [] : [{ name: plainName(name), node, isRequired }];
    });
    return {
      properties: Object.fromEntries(entries.map(({ name, node }) => [name, node])),
      required: entries.flatMap(({ name, isRequired }) => (isRequired ? [name] : [])),
    };
  };

  return { convert, propertiesOf };
};
export type Fields = ReturnType<typeof makeFields>;
