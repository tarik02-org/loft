import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// What Slack sends has more fields than its documents say, and not always those that they say. So each is read by itself,
// and none has to be there.

const asObjects = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown));
const asObject = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
const asText = Schema.decodeUnknownOption(Schema.NonEmptyString);

export type Fields = Readonly<Record<string, unknown>>;
export const fieldsOf = (value: unknown): Fields => Option.getOrElse(asObject(value), () => ({}));
export const listIn = (value: unknown): ReadonlyArray<unknown> => Option.getOrElse(asObjects(value), () => []);
export const allIn = (value: unknown): ReadonlyArray<Fields> => listIn(value).map(fieldsOf);
export const textIn = (fields: Fields, name: string): string | undefined => Option.getOrUndefined(asText(fields[name]));
