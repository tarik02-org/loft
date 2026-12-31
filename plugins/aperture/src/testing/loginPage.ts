import * as JsonText from "@loft/utils/JsonText";
import * as Schema from "effect/Schema";

const Within = Schema.Struct({
  frame: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  filling: Schema.optionalKey(
    Schema.Struct({
      origin: Schema.String,
      username: Schema.String,
      password: Schema.String,
      before: Schema.optionalKey(Schema.String),
      code: Schema.optionalKey(Schema.String),
    }),
  ),
});
type Given = NonNullable<(typeof Within.Type)["filling"]>;
/** What the code for the fields of a page is given, at its end. */
const decodeWithin = Schema.decodeUnknownSync(Schema.fromJsonString(Within));

export interface Shown {
  readonly url: string;
  readonly asks: ReadonlyArray<"username" | "password" | "code">;
  /** What else there is to fill in. */
  readonly fields?: ReadonlyArray<string>;
  /** Of the page that has these, if it is one within another. */
  readonly frame?: number;
  readonly longest?: number;
}

/** A page in a browser that is only in memory, as code of Loft finds it there. How a real one is read is no part of this. */
export const loginPage = (first: Shown) => {
  let shown = first;
  const given: Array<Given> = [];
  return {
    given,
    shows: (next: Shown) => {
      shown = next;
    },
    runs: (code: string): string | undefined => {
      const input = /^\}, (\{.*\})\)\);$/m.exec(code)?.[1];
      if (input === undefined) {
        return undefined;
      }
      const { filling } = decodeWithin(input);
      const { url, asks, fields = [], frame = null, longest = null } = shown;
      const isHere = filling === undefined || filling.origin === new URL(url).origin;
      if (filling !== undefined && isHere) {
        given.push(filling);
      }
      const has = (name: Shown["asks"][number]) =>
        isHere && asks.includes(name) && (filling === undefined || (filling[name] ?? "") !== "");
      const seen = { url, title: "Shop", fields, frame, longest };
      return `tab: 1\n\nloft: ${JsonText.of({ ...seen, username: has("username"), password: has("password"), code: has("code") })}\n`;
    },
  };
};
