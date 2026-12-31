import * as Schema from "effect/Schema";

// PostgreSQL has no place for a zero byte, neither in a `text` nor in `jsonb`, and `jsonb` none for half a character. An
// agent writes both now and then, in a script or in what a command printed, and must not lose its answer by that.

/** A text as the database takes it: a sign stands for each zero byte. */
export const storable = (text: string): string => text.replaceAll("\0", "\u2400").toWellFormed();

const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
const StorableJson = Schema.fromJsonString(Schema.Unknown, {
  replacer: (_, value) =>
    typeof value === "string"
      ? storable(value)
      : isRecord(value)
        ? Object.fromEntries(Object.entries(value).map(([name, one]) => [storable(name), one]))
        : value,
});
const decode = Schema.decodeSync(StorableJson);
const encode = Schema.encodeSync(StorableJson);

/** The same for a value that is written as JSON already. */
export const storableJson = (json: string): string =>
  /\\u(?:0000|d[89a-f])/i.test(json) ? encode(decode(json)) : json;
