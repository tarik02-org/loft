import * as Base64 from "effect/encoding/Base64";
import * as Predicate from "effect/Predicate";

import type { JsonObject } from "./McpContent.ts";

/** What a header may hold as it is: visible ASCII, with spaces only inside. */
const PLAIN = /^[!-~](?:[ -~]*[!-~])?$/;
const ENCODED = /^=\?base64\?.*\?=$/;

const headerValue = (value: string): string =>
  PLAIN.test(value) && !ENCODED.test(value) ? value : `=?base64?${Base64.encode(value)}?=`;

/**
 * The headers that repeat arguments a schema marks with `x-mcp-header`, so that proxies can route by them. The SDK adds
 * them to calls of tools and keeps the function to itself. A mark it would not accept never gets here, as it leaves out
 * what has one.
 */
export const paramHeaders = (schema: JsonObject, input: JsonObject): Record<string, string> => {
  const headers: Record<string, string> = {};
  const properties = schema["properties"];
  if (!Predicate.isReadonlyObject(properties)) {
    return headers;
  }
  for (const [name, property] of Object.entries(properties)) {
    const value = Object.hasOwn(input, name) ? input[name] : undefined;
    if (Predicate.isReadonlyObject(property) && value !== undefined && value !== null) {
      const header = "x-mcp-header" in property ? property["x-mcp-header"] : undefined;
      if (typeof header === "string" && typeof value !== "object") {
        headers[`Mcp-Param-${header}`] = headerValue(String(value));
      } else if (typeof value === "object" && !Array.isArray(value)) {
        Object.assign(headers, paramHeaders(property as JsonObject, value as JsonObject));
      }
    }
  }
  return headers;
};
