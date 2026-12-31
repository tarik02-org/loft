import * as PercentCode from "@loft/utils/PercentCode";
import * as JsonPointer from "effect/JsonPointer";
import * as Option from "effect/Option";

import type { JsonObject } from "../McpContent.ts";

import { isObject, isList, listOf, has, sentences, meaningOf, typeOf, merged, without } from "./words.ts";
import type { Raw } from "./words.ts";

/** A small schema can unfold to an endless one, and each part is paid for in every request. */
const MAX_PARTS = 500;

/** The choices of a schema, each with what it says besides; none if it has no choices. */
export const variantsOf = (raw: JsonObject): ReadonlyArray<JsonObject> | undefined => {
  const key = isList(raw["anyOf"]) ? "anyOf" : isList(raw["oneOf"]) ? "oneOf" : undefined;
  if (key !== undefined) {
    const shared = without(raw, key, "description", "title", "default", "examples", "nullable");
    const variants = listOf(raw[key]).map((variant) => (variant === true ? {} : variant));
    return variants
      .filter(isObject)
      .map((variant) =>
        typeof variant["$ref"] === "string" || has(variant, "allOf")
          ? { allOf: [shared, variant] }
          : merged(shared, variant),
      );
  }
  const { type } = raw;
  return isList(type)
    ? type.map((one) => merged(without(raw, "type", "description", "title", "default", "examples"), { type: one }))
    : undefined;
};

/** Follows references within a schema. It knows how much was unfolded so far. */
export const makeResolver = (schema: JsonObject) => {
  let count = 0;

  const pointedAt = (ref: string): Raw => {
    let current: Raw = schema;
    for (const step of ref.replace(/^#\/?/, "").split("/")) {
      // One that is written wrong stands for itself.
      const key = JsonPointer.unescapeToken(Option.getOrElse(PercentCode.decode(step), () => step));
      if (key !== "") {
        current = isObject(current) && has(current, key) ? current[key] : undefined;
      }
    }
    return current;
  };

  /** The schema itself, without references and `allOf`, and which references led to it. */
  const resolved = (raw: JsonObject, seen: ReadonlyArray<string>): { raw: JsonObject; seen: ReadonlyArray<string> } => {
    count += 1;
    const { $ref: ref } = raw;
    if (typeof ref === "string") {
      const rest = without(raw, "$ref");
      const target = ref.startsWith("#") && count < MAX_PARTS ? pointedAt(ref) : undefined;
      if (!isObject(target)) {
        return { raw: rest, seen };
      }
      if (seen.includes(ref)) {
        // One more round would never end, so from here on only its kind is said.
        const name = ref.split("/").at(-1) ?? "";
        const type = typeOf(target);
        return {
          raw: {
            ...(type === undefined ? {} : { type }),
            description: sentences(meaningOf(rest), name === "#" ? "Like all of this again." : `Another ${name}.`),
          },
          seen,
        };
      }
      return resolved(merged(target, rest), [...seen, ref]);
    }
    if (isList(raw["allOf"])) {
      const parts = raw["allOf"].filter(isObject).map((part) => resolved(part, seen));
      return {
        raw: parts.reduce((all, part) => merged(all, part.raw), without(raw, "allOf")),
        seen: [...new Set([...seen, ...parts.flatMap((part) => part.seen)])],
      };
    }
    return { raw, seen };
  };

  return { resolved, isSpent: () => count > MAX_PARTS };
};
export type Resolver = ReturnType<typeof makeResolver>;
