import * as JsonPointer from "effect/JsonPointer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { PartContent } from "./Thread.ts";

// The head of an item and its long parts, by where these belong: a path is a JSON Pointer.

export const isList = (value: Schema.Json): value is ReadonlyArray<Schema.Json> => Array.isArray(value);
export const isObject = (value: Schema.Json): value is Schema.JsonObject => Predicate.isReadonlyObject(value);

/** How much the head has of a text that is kept apart: none that is whole is likely to be just as long. */
export const KEPT_TEXT = 1000;

/** One step further in a JSON Pointer. */
export const under = (path: string, key: string | number): string => `${path}/${JsonPointer.escapeToken(String(key))}`;

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/** A head with those of its parts that there are, whole. */
export const putParts = (head: Schema.Json, parts: ReadonlyMap<string, PartContent>, path = ""): Schema.Json => {
  const part = parts.get(path);
  if (part !== undefined) {
    return part.mediaType === "text/plain" ? part.text : decodeJson(part.text);
  }
  if (isList(head)) {
    return head.map((one, index) => putParts(one, parts, under(path, index)));
  }
  return isObject(head)
    ? Object.fromEntries(Object.entries(head).map(([key, one]) => [key, putParts(one, parts, under(path, key))]))
    : head;
};
