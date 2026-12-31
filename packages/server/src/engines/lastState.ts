import { ownCall } from "@loft/domain/OwnTool";
import * as JsonText from "@loft/utils/JsonText";
import type * as Thread from "@loft/domain/Thread";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const MOST_FILES = 40;
const MOST_FAILED = 5;
const MOST_QUESTIONS = 3;
const LONGEST_CALL = 200;
const LONGEST_OUTPUT = 300;

const decodeInput = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));

/** The file that a call of Loft's own tools has written; nothing for one that writes none. */
const writtenBy = (name: string, given: unknown): string | undefined => {
  const call = ownCall(name, given);
  const file =
    call?.tool === "write" || call?.tool === "edit" ? call.given : call?.tool === "copy" ? call.given.to : undefined;
  return file === undefined ? undefined : Excerpt.line(`${file.path}${file.at === undefined ? "" : ` (${file.at})`}`);
};

const keyOf = ({ name, arguments: given }: Thread.ToolCall) => `${name} ${JsonText.of(given)}`;

/** What a call that was left came to counts as its result. */
const resultIn = (content: Thread.ItemContent): Omit<Thread.ToolResultItem, "_tag"> | undefined =>
  content._tag === "ToolResult"
    ? content
    : content._tag === "Outcome" && content.state !== "silent"
      ? {
          ...content,
          isError: content.state === "failed",
          ...(content.state === "stopped" ? { stopped: true as const } : {}),
        }
      : undefined;

interface Ended {
  readonly call: Thread.ToolCall;
  /** Nothing if it never answered. */
  readonly result: Omit<Thread.ToolResultItem, "_tag"> | undefined;
}

/**
 * Each, whether it asks or not. A pattern for questions alone would read a long text without an end again from each of
 * its letters.
 */
const SENTENCE = /[^.!?\n]+(?<asks>\?(?=\s|$))?/g;

/** What the agent asked last, if nobody has answered. */
function questionsIn(items: ReadonlyArray<Thread.Item>): ReadonlyArray<string> {
  const said = items.findLast(
    ({ content }) => content._tag === "User" || (content._tag === "Assistant" && content.text.trim() !== ""),
  )?.content;
  return said?._tag !== "Assistant"
    ? []
    : [...said.text.matchAll(SENTENCE)]
        .flatMap(({ 0: sentence, groups }) => (groups?.["asks"] === undefined ? [] : [Excerpt.line(sentence)]))
        .slice(-MOST_QUESTIONS);
}

/**
 * What somebody who goes on has to know of how things stand, and would not find in what was said last: files that were
 * changed, calls that failed or were cut off and were not made again, and what the agent wanted to know. By fixed rules,
 * so nobody is asked.
 */
export function lastState(items: ReadonlyArray<Thread.Item>): ReadonlyArray<string> {
  const results = new Map(
    items.flatMap(({ content }) => {
      const result = resultIn(content);
      return result === undefined ? [] : [[result.callId, result] as const];
    }),
  );
  const ended = items.flatMap(({ content }): ReadonlyArray<Ended> =>
    content._tag === "Assistant" ? content.toolCalls.map((call) => ({ call, result: results.get(call.callId) })) : [],
  );
  const files = new Set<string>();
  const failed = new Map<string, Ended>();
  const change = (name: string, given: unknown) => {
    const file = writtenBy(name, given);
    if (file !== undefined) {
      // The last that was changed is the last in the list.
      files.delete(file);
      files.add(file);
    }
  };
  for (const { call, result } of ended) {
    const key = keyOf(call);
    failed.delete(key);
    if (result === undefined || result.isError || result.stopped === true) {
      failed.set(key, { call, result });
      continue;
    }
    change(call.name, call.arguments);
    for (const inside of result.calls ?? []) {
      if (inside.state === "done") {
        change(inside.name, Option.getOrUndefined(decodeInput(inside.input)));
      }
    }
  }
  const questions = questionsIn(items);
  const paths = [...files].slice(-MOST_FILES);
  const left = files.size - paths.length;
  return [
    ...(paths.length === 0
      ? []
      : [
          [`Files that were changed, the last ones last${left === 0 ? "" : ` (${left} earlier ones are left out)`}:`]
            .concat(paths.map((path) => `- ${path}`))
            .join("\n"),
        ]),
    ...(failed.size === 0
      ? []
      : [
          ["Calls that failed or were cut off, and were not made again:"]
            .concat(
              [...failed.values()].slice(-MOST_FAILED).map(({ call, result }) => {
                const given = Excerpt.start(Excerpt.line(JsonText.of(call.arguments)), LONGEST_CALL);
                const became =
                  result === undefined || result.stopped === true
                    ? "was cut off"
                    : Excerpt.end(Excerpt.line(result.text), LONGEST_OUTPUT);
                return `- ${call.name} ${given}: ${became}`;
              }),
            )
            .join("\n"),
        ]),
    ...(questions.length === 0 ? [] : [`The agent had asked: ${questions.join(" ")}`]),
  ];
}
