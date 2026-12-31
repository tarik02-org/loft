import type { JsonObject } from "./McpContent.ts";

import { isObject, sentences, meaningOf, rulesOf } from "./offered/words.ts";
import { ofChoices } from "./offered/choices.ts";
import { makeFields, withNull } from "./offered/fields.ts";
import { makeNames } from "./offered/names.ts";
import { makeResolver, variantsOf } from "./offered/resolving.ts";

/**
 * What a model is offered of a tool's arguments. Providers refuse a whole request for one schema they do not take, so
 * this has only what OpenAI, Anthropic and Google all do: one `type` for each part, `properties` with plain names,
 * `items`, `enum` of texts, `anyOf` with nothing beside it, and simple limits. All else a schema says is put in words.
 */
export interface ModelSchema {
  readonly parameters: JsonObject;
  /** What cannot be said of any one argument, for the tool's description. Empty if there is nothing. */
  readonly note: string;
  /** Arguments with the server's own names, where a model has to use others. */
  readonly restore: (input: JsonObject) => JsonObject;
}

export const modelSchema = (schema: JsonObject): ModelSchema => {
  const names = makeNames();
  const resolver = makeResolver(schema);
  const fields = makeFields(resolver, names);
  const { resolved } = resolver;
  const { convert, propertiesOf } = fields;

  const top = resolved(schema, []);
  const variants = variantsOf(top.raw)?.filter((variant) => variant["type"] !== "null");
  const { properties, required, note } =
    variants !== undefined && variants.length > 0
      ? ofChoices(resolver, fields, top.raw, variants, top.seen)
      : { ...propertiesOf(top.raw, 0, top.seen), note: meaningOf(top.raw) };
  const rest = top.raw["additionalProperties"];
  const isMap = isObject(rest) && Object.keys(rest).length > 0;

  return {
    parameters: {
      type: "object",
      properties,
      ...(required.length === 0 ? {} : { required }),
      ...(isMap ? { additionalProperties: withNull(convert(rest, 1, top.seen)) ?? true } : {}),
    },
    note: sentences(note, rulesOf(top.raw)),
    restore: names.restore,
  };
};
