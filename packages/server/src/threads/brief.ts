import { isList, isObject } from "@loft/domain/itemParts";
import * as Thread from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

// What the app is sent of the agent's work first: as much as the rows say. What calls were given and answered is most of
// a thread, and nobody sees it before they open a row.

/** So much of an argument or a thought has any line that a row makes of it. */
const LINE = 200;
/** The same of a text in a list, which only says a name there, and how much of a list there is. */
const LISTED = 40;
const LIST = 1000;

const cutText = (text: string, most: number) => (text.length > most ? text.slice(0, most).toWellFormed() : text);

/** The beginning of a value; itself if that is all. */
function cut(value: Schema.Json, most: number): Schema.Json {
  if (typeof value === "string") {
    return cutText(value, most);
  }
  if (isList(value)) {
    let length = 0;
    const first = value
      .map((one) => cut(one, LISTED))
      .filter((one) => {
        length += JsonText.of(one).length;
        return length <= LIST;
      });
    return first.length === value.length && first.every((one, index) => one === value[index]) ? value : first;
  }
  if (isObject(value)) {
    const entries = Object.entries(value).map(([name, one]) => [name, cut(one, most)] as const);
    return entries.every(([name, one]) => one === value[name]) ? value : Object.fromEntries(entries);
  }
  return value;
}

function cutArguments({ name: tool, arguments: given }: Thread.ToolCall): Schema.JsonObject {
  // Without a description its row says what all of the command is about, so that nothing it changes is left out.
  const isNamedByCommand = tool === "bash" && given["description"] === undefined;
  const entries = Object.entries(given).map(
    ([name, one]) => [name, isNamedByCommand && name === "command" ? one : cut(one, LINE)] as const,
  );
  return entries.every(([name, one]) => one === given[name]) ? given : Object.fromEntries(entries);
}

/** An item as its rows need it; the same one if there is no more of it. */
function brief(item: Thread.ItemHead): Thread.ItemHead {
  const { content, parts } = item;
  if (content._tag === "ToolResult") {
    const { calls = [] } = content;
    if (content.text === "" && calls.length === 0) {
      return item;
    }
    const isCounted = calls.length === 0 || parts.some(({ path }) => path === "/calls");
    return {
      ...item,
      content: { ...content, text: "", ...(calls.length === 0 ? {} : { calls: [] }) },
      // The row says how many calls a script has made.
      parts: isCounted
        ? parts
        : [
            ...parts,
            {
              path: "/calls",
              mediaType: "application/json",
              size: JsonText.of(calls).length,
              count: calls.length,
            },
          ],
      isBrief: true,
    };
  }
  if (content._tag === "Assistant") {
    const thinking = cutText(content.thinking, LINE);
    const toolCalls = content.toolCalls.map((call) => {
      const given = cutArguments(call);
      if (given === call.arguments) {
        return call;
      }
      const changed =
        call.changed ?? (call.name === "edit" || call.name === "write" ? Thread.editLinesOf(call) : undefined);
      return { ...call, arguments: given, ...(changed === undefined ? {} : { changed }) };
    });
    return thinking === content.thinking && toolCalls.every((call, index) => call === content.toolCalls[index])
      ? item
      : { ...item, content: { ...content, thinking, toolCalls }, isBrief: true };
  }
  return item;
}

/** Turns with what their rows say. `threads.heads` has the rest. */
export const inBrief = (turns: ReadonlyArray<Thread.Turn>): ReadonlyArray<Thread.Turn> =>
  turns.map((turn) => ({ ...turn, items: turn.items.map(brief) }));

/**
 * What somebody finds when they open a thread, or come back to it, in brief. What is done while they look on comes whole:
 * a row that was opened while its command ran would be empty for a moment.
 */
export const beganInBrief = <E, R>(
  events: Stream.Stream<Thread.ThreadEvent, E, R>,
): Stream.Stream<Thread.ThreadEvent, E, R> =>
  events.pipe(
    Stream.mapAccum(
      () => true,
      (isFirst, event) => [
        false,
        [isFirst && event._tag === "Turns" ? { ...event, turns: inBrief(event.turns) } : event],
      ],
    ),
  );
