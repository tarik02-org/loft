import type { OwnTool } from "@loft/domain/OwnTool";
import * as Predicate from "effect/Predicate";
import { withPlainMentions } from "@loft/domain/Mention";
import type { ItemPlace } from "@loft/domain/Search";
import { writerOf } from "@loft/domain/Speaker";
import type { Speaker } from "@loft/domain/Speaker";
import type * as Thread from "@loft/domain/Thread";
import * as Excerpt from "@loft/utils/Excerpt";

/** Something of an item that can be found. */
interface Searchable {
  /** 0 for the item's own text, and from 1 on its calls. */
  readonly part: number;
  readonly who: Speaker;
  readonly text: string;
}

/** Of a message, which may have a whole log pasted into it. */
const LONGEST_MESSAGE = 100_000;
/** Of what a plugin put there. */
const LONGEST_ITEM = 4000;
/** Of what a call was given, together. */
const LONGEST_CALL = 4000;

/** Arguments with what is written into files: that is found in the files. */
const CONTENTS = new Set(["content", "edits", "oldText", "newText"]);

/** Who searches would find mostly that somebody has searched. */
const SEARCHES: ReadonlySet<string> = new Set<OwnTool>(["search_threads", "read_thread"]);

/** Texts and numbers in what a call was given, at any depth. */
const valuesIn = (value: unknown): ReadonlyArray<string> =>
  typeof value === "string"
    ? [value]
    : typeof value === "number"
      ? [String(value)]
      : Predicate.isObjectOrArray(value)
        ? Object.values(value).flatMap(valuesIn)
        : [];

const callText = ({ name, arguments: given }: Thread.ToolCall) => {
  const values = Object.entries(given).flatMap(([key, value]) => (CONTENTS.has(key) ? [] : valuesIn(value)));
  return Excerpt.clip([name, ...values].join("\n"), LONGEST_CALL);
};

/**
 * What people look for: messages, and calls by what they were given, such as a command or a path. What calls answered is
 * long and mostly not theirs, and what mattered in it is in what the agent said. Thoughts are left out as well, what a
 * subagent reported, which is in its own thread, and what Loft itself says of the thread.
 */
export function searchableIn(content: Thread.ItemContent): ReadonlyArray<Searchable> {
  switch (content._tag) {
    case "User": {
      const { attachments = [], captures = [], lineComments = [], folders = [] } = content;
      const beside = [
        ...lineComments.flatMap(({ comment, path }) => [withPlainMentions(comment), path]),
        ...captures.flatMap(({ title, url }) => [title, url ?? ""]),
        ...attachments.map(({ name }) => name),
        ...folders.map(({ path }) => path),
      ];
      const text = [withPlainMentions(content.text), ...beside].filter((line) => line.trim() !== "").join("\n");
      return text === ""
        ? []
        : [
            {
              part: 0,
              who: writerOf(content),
              text: Excerpt.clip(text, LONGEST_MESSAGE),
            },
          ];
    }
    case "Assistant":
      return [
        ...(content.text.trim() === ""
          ? []
          : [
              {
                part: 0,
                who: "agent" as const,
                text: Excerpt.clip(withPlainMentions(content.text), LONGEST_MESSAGE),
              },
            ]),
        ...content.toolCalls.flatMap((call, index) =>
          SEARCHES.has(call.name) ? [] : [{ part: index + 1, who: "tool" as const, text: callText(call) }],
        ),
      ];
    case "Plugin":
      return content.text === "" ? [] : [{ part: 0, who: "plugin", text: Excerpt.clip(content.text, LONGEST_ITEM) }];
    case "ToolResult":
    case "Outcome": {
      // What a person wrote as they were asked is theirs, as a message is.
      const { byPerson = [] } = content;
      return byPerson.length === 0
        ? []
        : [{ part: 0, who: "person", text: Excerpt.clip(byPerson.join("\n"), LONGEST_MESSAGE) }];
    }
    case "Report":
    case "Wake":
    case "Restart":
    case "Compaction":
    case "Choice":
    case "Environment":
    case "Handover":
    case "Failure":
    case "Instructions":
      return [];
  }
}

/** Where a part of the item at a position is. */
export function placeOf(position: number, content: Thread.ItemContent, part: number): ItemPlace {
  const call =
    content._tag === "Assistant"
      ? content.toolCalls[part - 1]
      : content._tag === "ToolResult" || content._tag === "Outcome"
        ? content
        : undefined;
  return call === undefined ? { _tag: "Text", position } : { _tag: "Call", position, callId: call.callId };
}
