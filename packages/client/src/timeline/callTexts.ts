import { ownCall } from "@loft/domain/OwnTool";
import type { ArgumentName } from "@loft/domain/OwnTool";
import type { ScriptCall } from "@loft/domain/Thread";
import { answerIn } from "@loft/domain/ToolFacts";
import * as PlainText from "@loft/utils/PlainText";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Work } from "#/timeline/row.ts";
import { textIn } from "#/timeline/toolCalls.ts";
import { lookOf } from "#/timeline/toolLooks.ts";

// What an opened line of the work log says.

export type Call = Extract<Work["content"], { readonly _tag: "Call" }>;

/** What a call has answered, or printed until now, without what its tool says to the agent. */
export const answerOf = ({ result, output }: Call) => (result === undefined ? output : answerIn(result.text, result));

/** Whether that is no text, as of a picture that was read as one. */
export const isGarbled = (content: Call): boolean => PlainText.isGarbled(answerOf(content));

/** Whether the label has something of the call that its details have not. */
export const saysMore = ({ content }: Work) =>
  content._tag === "Call" && lookOf(content.call.name).saysMore?.(content.call) === true;

/** A text of a call or a thought; nothing where it has none. */
export type Picked = (content: Work["content"]) => string | undefined;
export const thoughtIn: Picked = (content) => (content._tag === "Thought" ? content.text : undefined);
export const argumentIn =
  (name: ArgumentName): Picked =>
  (content) =>
    content._tag === "Call" ? textIn(content.call, name) : undefined;
export const outputIn: Picked = (content) =>
  content._tag === "Call" ? (content.result?.text ?? content.output) : undefined;

/** How much of an output is quoted while it has no place yet: its end says how it goes. */
const QUOTED_LINES = 30;
export const quotedEnd = (output: string): string => output.split("\n").slice(-QUOTED_LINES).join("\n");

/** The credentials that a command was given, each with the variable that it is in. */
export const givenTo = ({ call }: Call): ReadonlyArray<readonly [variable: string, credential: string]> => {
  const own = ownCall(call.name, call.arguments);
  return Object.entries((own?.tool === "bash" ? own.given.credentials : undefined) ?? {});
};

const Edits = Schema.Array(Schema.Struct({ oldText: Schema.String, newText: Schema.String }));
const decodeEdits = Schema.decodeUnknownOption(Edits);

export interface Change {
  readonly before: string;
  readonly after: string;
}

/** What the call changes. Pi also takes a single edit without a list. */
export function changesOf({ call }: Pick<Call, "call">): ReadonlyArray<Change> {
  const { content, edits, oldText, newText } = call.arguments;
  if (typeof content === "string") {
    return [{ before: "", after: content }];
  }
  const found = Option.getOrElse(decodeEdits(edits ?? [{ oldText, newText }]), () => []);
  return found.map((edit) => ({ before: edit.oldText, after: edit.newText }));
}

/** What was read of a file, and from which line on. */
export function readIn(content: Call): { readonly code: string; readonly first: number; readonly last: number } {
  const { offset } = content.call.arguments;
  const first = typeof offset === "number" ? offset : 1;
  const code = answerOf(content).replace(/\n$/, "");
  return { code, first, last: first + code.split("\n").length - 1 };
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));
const decodeInput = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));

/** JSON with a line for each of its parts, as most servers send it without any. */
export function readable(text: string): { readonly text: string; readonly language: "json" | "text" } {
  const value = Option.getOrUndefined(decodeJson(text));
  return typeof value === "object" && value !== null
    ? { text: JSON.stringify(value, null, 2), language: "json" }
    : { text, language: "text" };
}

/** What a script gave to a call. A long one is cut, and no JSON any more. */
export const inputOf = ({ input }: Pick<ScriptCall, "input">): ReadonlyArray<readonly [string, Schema.Json]> =>
  Option.match(decodeInput(input), {
    onNone: () => [["arguments", input] as const],
    onSome: (given) => Object.entries(given),
  });
