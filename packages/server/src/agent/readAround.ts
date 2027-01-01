import { ABOUT_SET_OFF, setOff } from "@loft/domain/setOff";
import { isAnswered } from "@loft/domain/Speaker";
import type { Speaker } from "@loft/domain/Speaker";
import type * as Thread from "@loft/domain/Thread";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Iso from "@loft/utils/Iso";

import type { ReadingOf } from "../registry/PluginRegistry.ts";
import { ASKED, linesOf, wholeAt } from "./threadText.ts";

/** How much of each item is shown, and of all together. */
const LONGEST_ITEM = 4000;
const LONGEST_RESULT = 800;
const LONGEST_ANSWER = 40_000;
/** Of the one item that is asked for alone. */
const LONGEST_ALONE = 90_000;

/** What agents are told of who said something. */
export const SPEAKERS: Readonly<Record<Speaker, string>> = {
  person: "the person",
  agent: "the agent",
  otherAgent: "another agent",
  automation: "an automation",
  outside: "a program outside",
  tool: "a call",
  plugin: "from outside",
};

const cut = (text: string, longest: number, { position }: Thread.Item, isAlone: boolean) =>
  isAlone ? Excerpt.counted(text, LONGEST_ALONE) : Excerpt.counted(text, longest, wholeAt(position));

/** Of what a call answered it is the beginning, which nobody else would tell. */
function readItem(item: Thread.Item, readingOf: ReadingOf, isAlone: boolean): string {
  const { content } = item;
  if (content._tag !== "ToolResult") {
    const lines = isAlone ? linesOf(item, readingOf, LONGEST_ALONE) : linesOf(item, readingOf);
    return cut(lines.join("\n"), LONGEST_ITEM, item, isAlone);
  }
  const head = isAnswered(content) ? `## ${ASKED}` : `[${content.name} ${content.isError ? "failed" : "answered"}]`;
  return content.text === "" ? head : `${head}\n${setOff(cut(content.text, LONGEST_RESULT, item, isAlone))}`;
}

interface ReadItem {
  readonly position: number;
  readonly at: number;
  readonly text: string;
}

interface ReadItems {
  readonly items: ReadonlyArray<ReadItem>;
  /** The positions of those that there was no room for. */
  readonly left: ReadonlyArray<number>;
}

/** As many as there is room for, from the one at a position on to both sides. One that is alone is there whole. */
export function itemsRead(
  items: ReadonlyArray<Thread.Item>,
  position: number,
  readingOf: ReadingOf,
  isAlone = false,
): ReadItems {
  const after = items.findIndex((item) => item.position >= position);
  const middle = after === -1 ? items.length - 1 : after;
  const nearest = items
    .map((item, index) => ({
      index,
      position: item.position,
      at: item.createdAt,
      text: readItem(item, readingOf, isAlone),
    }))
    .filter(({ text }) => text !== "")
    .toSorted((one, other) => Math.abs(one.index - middle) - Math.abs(other.index - middle));
  const read: Array<(typeof nearest)[number]> = [];
  let length = 0;
  for (const item of nearest) {
    length += item.text.length;
    if (length > LONGEST_ANSWER && !isAlone) {
      break;
    }
    read.push(item);
  }
  return {
    items: read.toSorted((one, other) => one.index - other.index).map(({ index: _index, ...item }) => item),
    left: nearest
      .slice(read.length)
      .map((item) => item.position)
      .toSorted((one, other) => one - other),
  };
}

/** The same as an agent reads it. */
export const aroundText = ({ items, left }: ReadItems): ReadonlyArray<string> => [
  ABOUT_SET_OFF,
  ...items.map(({ position, at, text }) => `(${position}, ${Iso.minute(at)})\n${text}`),
  ...(left.length === 0 ? [] : [`[There was no room for those at ${left.join(", ")}: read them at these positions]`]),
];
