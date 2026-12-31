import * as JsonText from "@loft/utils/JsonText";

import type { JsonObject } from "../McpContent.ts";

import { isObject, listOf, partsOf, has, sentences, meaningOf, eitherOf } from "./words.ts";
import type { Fields } from "./fields.ts";
import type { Resolver } from "./resolving.ts";

/** No provider takes a choice at the top, so all arguments of all choices are offered, and what goes together told. */
export const ofChoices = (
  { resolved }: Resolver,
  { propertiesOf }: Fields,
  raw: JsonObject,
  variants: ReadonlyArray<JsonObject>,
  seen: ReadonlyArray<string>,
) => {
  const sets = variants.map((variant) => {
    const one = resolved(variant, seen);
    const { properties, required } = propertiesOf(one.raw, 1, one.seen);
    return { properties, required, words: meaningOf(one.raw) };
  });
  const all = new Set(sets.flatMap(({ properties }) => Object.keys(properties)));
  const shown = ({ properties, required, words }: (typeof sets)[number]) => {
    const fields = Object.entries(properties).map(([name, node]) => {
      const [only, ...others] = listOf(partsOf(node)["enum"]);
      const value = only !== undefined && others.length === 0 ? `: ${JsonText.of(only)}` : "";
      return `${name}${required.includes(name) ? "" : "?"}${value}`;
    });
    return `- { ${fields.join(", ")} }${words === "" ? "" : ` ${words}`}`;
  };
  const told = new Set(sets.map(shown));
  return {
    properties: Object.fromEntries(
      [...all].flatMap((name) => {
        const nodes = sets.flatMap(({ properties }) => {
          const node = has(properties, name) ? properties[name] : undefined;
          return isObject(node) ? [node] : [];
        });
        const node = eitherOf(nodes);
        return node === undefined ? [] : [[name, node]];
      }),
    ),
    required: [...all].filter((name) => sets.every((set) => set.required.includes(name))),
    note: sentences(
      meaningOf(raw),
      told.size > 1 ? `The arguments are one of these sets:\n${[...told].join("\n")}` : "",
    ),
  };
};
