import * as JsonText from "@loft/utils/JsonText";
import type { Capture } from "@loft/domain/Capture";
import { linesLabel, placeLabel } from "@loft/domain/LineComment";
import { renderMention, replaceAllMentions, replaceMentions } from "@loft/domain/Mention";
import { ABOUT_SET_OFF, inLine, setOff } from "@loft/domain/setOff";
import { isAnswered, writerOf } from "@loft/domain/Speaker";
import type { Writer } from "@loft/domain/Speaker";
import type * as Thread from "@loft/domain/Thread";
import { calledOf } from "@loft/domain/Who";
import * as Excerpt from "@loft/utils/Excerpt";

import { quotingSetOff } from "../history/render/citations.ts";
import { renderNews } from "../history/render/news.ts";
import { renderWake } from "../history/render/wake.ts";
import type { ReadingOf } from "../registry/PluginRegistry.ts";

/** Heads what a person answered to a question, which counts as what they say in a message does. */
export const ASKED = "Person, as they were asked";

const WRITERS: Readonly<Record<Exclude<Writer, "outside">, string>> = {
  person: "Person",
  otherAgent: "Task from its agent",
  automation: "An automation",
  plugin: "Loft, about its work",
};

const headOf = (message: Thread.UserItem): string => {
  if (message.by !== undefined) {
    return `Agent of the thread ${inLine(message.by.title)}`;
  }
  if (message.writer !== undefined) {
    return `${inLine(calledOf(message.writer))}${message.writer.isBot === true ? ", a bot" : ""}, in the service ${inLine(message.writer.service)}`;
  }
  if (message.report !== undefined) {
    return `A report of others in ${inLine(message.via?.name ?? "a service outside")}`;
  }
  const writer = writerOf(message);
  return writer === "outside" ? `A program outside, by the access ${inLine(message.access ?? "")}` : WRITERS[writer];
};

/** How an agent reads all of an item that is cut. */
export const wholeAt = (position: number): string => `\`read_thread\` at ${position} with \`around: 0\` has all of it`;

/** The most characters of what a tool was given. */
const LONGEST_INPUT = 300;
const inputOf = (input: unknown, longest: number, how: string): string => {
  const text = JsonText.of(input);
  return text === "{}" ? "" : `: ${Excerpt.counted(text, longest, how)}`;
};

/** With the number of a capture, as strangers may have written its title, and the text is of who sent it. */
const withoutTitles = (text: string, { captures = [] }: Thread.UserItem): string =>
  replaceAllMentions(text, (mention, link) => {
    if (mention.plugin !== undefined || mention.kind !== "capture") {
      return link;
    }
    const index = captures.findIndex(({ id }) => id === mention.id);
    return index === -1 ? "[capture]" : `[capture ${index + 1}]`;
  });

/** The most characters of what a message quotes, which its link has whole. */
const LONGEST_QUOTED = 2000;

const captureLine = ({ title, url }: Pick<Capture, "title" | "url">) =>
  `[with a capture: ${inLine(title)}${url === null ? "" : `, ${inLine(url)}`}]`;

/** What an item of another thread is to an agent that reads there. */
export const linesOf = (
  { content, createdAt, position }: Thread.Item,
  readingOf: ReadingOf,
  longestInput = LONGEST_INPUT,
): ReadonlyArray<string> => {
  switch (content._tag) {
    case "User":
      return [
        `## ${headOf(content)}`,
        ...quotingSetOff(
          // A comment is part of the address, where nobody would read it. What is there still is quoted with it.
          replaceMentions(withoutTitles(content.text, content), (mention, link) =>
            mention.plugin === undefined &&
            mention.comment !== undefined &&
            content.citations?.some(({ id }) => id === mention.id) !== true
              ? `${renderMention({ kind: mention.kind, id: mention.id, label: mention.label })}${mention.comment === "" ? "" : ` (of this: ${mention.comment})`}`
              : link,
          ),
          content.citations ?? [],
          LONGEST_QUOTED,
        ),
        ...(content.lineComments ?? []).map(
          (one) =>
            `[of ${one._tag === "File" ? `the whole file ${inLine(one.path)}` : one._tag === "Place" ? `the picture ${inLine(one.path)}, at ${placeLabel(one.place)}` : `${inLine(one.path)}, ${linesLabel(one)}`}]\n${setOff(withoutTitles(one.comment, content))}`,
        ),
        ...(content.folders ?? []).map(
          ({ path, environment }) => `[about the folder ${inLine(path)} at ${inLine(environment)}]`,
        ),
        ...(content.captures ?? []).map(captureLine),
      ];
    case "Report":
      return [
        `## ${content.isThread === true ? "The thread that it wrote to," : "Its subagent"} ${inLine(content.title)} (${content.state})`,
        ...quotingSetOff(content.text, content.citations ?? [], LONGEST_QUOTED),
        ...(content.captures ?? []).map(captureLine),
      ];
    case "Outcome":
      return [
        content.state === "silent"
          ? `## Its ${content.name} goes on, and is silent`
          : isAnswered(content)
            ? `## ${ASKED}`
            : `## What its ${content.name} came to (${content.state})`,
        setOff(content.text),
      ];
    case "Wake":
      return content.happenings.length === 0 ? [] : ["## What woke it", setOff(renderWake(content.happenings))];
    case "Plugin": {
      const news = renderNews([{ createdAt, content }], readingOf);
      return news === undefined ? [] : ["## What happened", setOff(news)];
    }
    case "Assistant":
      return [
        ...(content.text === ""
          ? []
          : ["## Agent", ...quotingSetOff(content.text, content.citations ?? [], LONGEST_QUOTED)]),
        ...content.toolCalls.map(
          (call) => `[called ${call.name}${inputOf(call.arguments, longestInput, wholeAt(position))}]`,
        ),
        ...(content.error === null ? [] : [`[failed: ${inLine(content.error)}]`]),
      ];
    case "Compaction":
      return ["## What was before, in short", setOff(content.summary)];
    case "Failure":
      return [`[failed: ${inLine(content.text)}]`];
    // What calls answered is long, and what mattered in it is in what the agent said.
    case "ToolResult":
    case "Restart":
    case "Choice":
    case "Environment":
    case "Handover":
    case "Instructions":
      return [];
  }
};

/** The most characters of a thread, and of one item in it. */
const LONGEST = 48_000;
const LONGEST_ITEM = 40_000;

/** A thread as an agent reads it, or its last items if it is long. */
export function threadText(items: ReadonlyArray<Thread.Item>, readingOf: ReadingOf): string {
  const all = items.flatMap((item) => {
    const text = linesOf(item, readingOf).join("\n\n");
    const { position } = item;
    return text === "" ? [] : [{ position, text: Excerpt.counted(text, LONGEST_ITEM, wholeAt(position)) }];
  });
  let [from, length] = [all.length, 0];
  for (const { text } of all.toReversed()) {
    length += text.length;
    if (length > LONGEST) {
      break;
    }
    from -= 1;
  }
  const before = all[from - 1];
  return [
    ABOUT_SET_OFF,
    ...(before === undefined
      ? []
      : [`[Only the end is shown. \`read_thread\` at ${before.position} has what was before, and so on]`]),
    ...all.slice(from).map(({ text }) => text),
  ].join("\n\n");
}
