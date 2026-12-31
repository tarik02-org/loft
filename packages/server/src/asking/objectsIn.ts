import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const read = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)));
/** So many braces may end one: of an answer that is nothing but braces no more are tried. */
const MOST_ENDS = 40;

/**
 * The JSON objects in what a model wrote, wherever they stand: in a block of code, in a list, or behind words that have
 * braces too. Those within another one are not listed by themselves.
 */
export function objectsIn(text: string): ReadonlyArray<string> {
  const ends = Array.from(text.matchAll(/\}/g), ({ index }) => index + 1);
  const found: Array<string> = [];
  let from = 0;
  for (const { index: start } of text.matchAll(/\{/g)) {
    const end =
      start < from
        ? undefined
        : ends
            .filter((one) => one > start)
            .slice(0, MOST_ENDS)
            .find((one) => Option.isSome(read(text.slice(start, one))));
    if (end !== undefined) {
      found.push(text.slice(start, end));
      from = end;
    }
  }
  return found;
}
