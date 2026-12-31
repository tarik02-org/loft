import * as Fnv1a from "effect/encoding/Fnv1a";
import type * as Schema from "effect/Schema";

import type { JsonObject } from "../McpContent.ts";

import { isObject, isList, partsOf } from "./words.ts";

const MAX_NAME = 64;

const PLAIN_NAME = /^[a-zA-Z0-9_.-]{1,64}$/;

/** Not a secret, only a name that is the same each time and that no other argument has. */
const hashOf = (text: string): string => Fnv1a.hash32(text).toString(16).padStart(8, "0");

/** Names of arguments that providers take, and the way back to the server's own. */
export const makeNames = () => {
  /** The server's names by those a model uses. */
  const names = new Map<string, string>();

  const plainName = (name: string): string => {
    if (PLAIN_NAME.test(name)) {
      return name;
    }
    const plain = `${name.replaceAll(/[^a-zA-Z0-9_.-]+/g, "_").slice(0, MAX_NAME - 9)}_${hashOf(name)}`;
    names.set(plain, name);
    return plain;
  };

  const restored = (value: Schema.Json): Schema.Json =>
    isList(value)
      ? value.map(restored)
      : isObject(value)
        ? Object.fromEntries(Object.entries(value).map(([name, one]) => [names.get(name) ?? name, restored(one)]))
        : value;

  return {
    plainName,
    restore: (input: JsonObject): JsonObject => (names.size === 0 ? input : partsOf(restored(input))),
  };
};
export type Names = ReturnType<typeof makeNames>;
