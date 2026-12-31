import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const readObject = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)));

/** What some models think before they answer, where their provider does not set that apart. */
export const withoutThought = (text: string): string =>
  text.replace(/^\s*<(?<sign>think|thinking|reasoning)>[\s\S]*?<\/\k<sign>>/i, "").trim();

/** Without a block of code around all of it. Two of them stay. */
const withoutBlock = (text: string): string =>
  /^(?<fence>`{3,})[^\n`]*(?<inside>(?:(?!\n\k<fence>)[\s\S])*)\n\k<fence>$/.exec(text)?.groups?.["inside"]?.trim() ??
  text;

/** The text in an answer that was to be nothing else: small models like to put it in JSON, as `{"title": "…"}`. */
export function plainText(answer: string): string {
  const text = withoutBlock(answer.trim());
  const [said, ...others] = Object.values(Option.getOrElse(readObject(text), () => ({})));
  return typeof said === "string" && others.length === 0 ? said.trim() : text;
}
