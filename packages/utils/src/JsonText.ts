import * as Schema from "effect/Schema";

import * as Excerpt from "./Excerpt.ts";

/** What came as JSON as its text: for a key, or a model. What has a schema is encoded with that instead. */
export const of: (value: unknown) => string = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** The same with each long text in it cut, which then says how to get the rest. */
export const shortened = (value: Schema.Json, longest: number, how: string): Schema.Json => {
  if (typeof value === "string") {
    return Excerpt.counted(value, longest, how);
  }
  if (Array.isArray(value)) {
    return value.map((one) => shortened(one, longest, how));
  }
  return typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, shortened(one, longest, how)]))
    : value;
};
