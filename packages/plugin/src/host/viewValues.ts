import { othersOf } from "@loft/domain/View";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// How `web/view.tsx` names what it keeps, and writes and reads it.

/** Names stay apart whatever is in them: `a/b` in `c` is not `b` in `c/a`. */
export const keyOf = (path: ReadonlyArray<string>): string => path.map(PercentCode.encode).join("/");

/** An address as one text, by which stores know their values. */
export const idOf = ({ tab, key }: { readonly tab: string; readonly key: string }): string => `${tab}\n${key}`;

const DRAFT = "draft/";
/** Where a draft is: in no tab, so it outlives that. */
export const draftAt = (name: string) => ({ tab: "", key: `${DRAFT}${PercentCode.encode(name)}` });
export const isDraft = ({ tab, key }: { readonly tab: string; readonly key: string }): boolean =>
  tab === "" && key.startsWith(DRAFT);

/** By what a draft is kept that stands by itself. No kind has a space. */
export const draftName = (kind: string, id: string): string => `${kind} ${id}`;
/** The two of a key that `draftAt` has made of it. */
export const partsOfName = (key: string): { readonly kind: string; readonly id: string } => {
  const name = Option.getOrElse(PercentCode.decode(key.slice(DRAFT.length)), () => "");
  const at = name.indexOf(" ");
  return { kind: name.slice(0, Math.max(at, 0)), id: name.slice(at + 1) };
};

/** Where the other versions of a draft are that were written elsewhere at the same time, the last one at the end. */
export const othersAt = ({ key }: { readonly key: string }) => ({ tab: "", key: othersOf(key) });
export const othersIn = (json: Schema.Json | undefined): ReadonlyArray<Schema.Json> =>
  Array.isArray(json) ? json : [];

/** Of what JSON can hold. */
export type ViewSchema<Value> = Schema.Codec<Value, Schema.Json>;

interface Coder<Value> {
  readonly decode: (json: Schema.Json) => Option.Option<Value>;
  readonly encode: (value: Value) => Schema.Json;
}

/** What is written here is read back as the same thing, and large ones are not decoded at each key a person types. */
function remembering<Value>({ decode, encode }: Coder<Value>): Coder<Value> {
  const known = new WeakMap<object, Option.Option<Value>>();
  return {
    decode: (json) => {
      if (typeof json !== "object" || json === null) {
        return decode(json);
      }
      const decoded = known.get(json) ?? decode(json);
      known.set(json, decoded);
      return decoded;
    },
    encode: (value) => {
      const json = encode(value);
      if (typeof json === "object" && json !== null) {
        known.set(json, Option.some(value));
      }
      return json;
    },
  };
}
// Made once for each schema, as making them is slow.
const coders = new WeakMap<object, unknown>();
export function coderOf<Value>(schema: ViewSchema<Value>): Coder<Value> {
  const known = coders.get(schema);
  if (known !== undefined) {
    // SAFETY: it was made for this schema below.
    return known as Coder<Value>;
  }
  const coder = remembering<Value>({
    decode: Schema.decodeUnknownOption(schema),
    encode: Schema.encodeSync(schema),
  });
  coders.set(schema, coder);
  return coder;
}

/** What was kept, or how it is at first: also when an older or a newer app has kept something else there. */
export const decodeView = <Value>(schema: ViewSchema<Value>, json: Schema.Json | undefined, initial: Value): Value =>
  json === undefined ? initial : Option.getOrElse(coderOf(schema).decode(json), () => initial);
