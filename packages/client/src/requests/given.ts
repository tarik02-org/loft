import type { Action } from "@loft/domain/Access";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Given = Schema.Record(Schema.String, Schema.Json);
const decodeGiven = Schema.decodeUnknownOption(Schema.fromJsonString(Given));

/**
 * What a tool is to be called with, by its names. Nothing for what is no call, or where these would say something else
 * than the text does, which is what the person agrees to: a long one is cut, and no JSON any more.
 */
export function givenIn({ kind, detail }: Pick<Action, "kind" | "detail">): typeof Given.Type | undefined {
  const given = kind === "tool.call" || kind === "server.call" ? Option.getOrUndefined(decodeGiven(detail)) : undefined;
  return given !== undefined && JSON.stringify(given, null, 2) === detail ? given : undefined;
}

/** A text that would look like something else in JSON is written as there. */
export const saidInJson = (text: string): string =>
  text === "" || /^(?:true|false|null|-?\d[\d.eE+-]*)$/.test(text) ? JSON.stringify(text) : text;
