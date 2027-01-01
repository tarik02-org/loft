import { tagged } from "@loft/domain/messageTags";
import * as JsonText from "@loft/utils/JsonText";
import * as Duration from "effect/Duration";
import { isAnswered, writerOf } from "@loft/domain/Speaker";
import type { Writer } from "@loft/domain/Speaker";
import type * as Thread from "@loft/domain/Thread";
import { isSkill, mentionsIn } from "@loft/domain/Mention";
import { ABOUT_SET_OFF, inLine, setOff, strangersData } from "@loft/domain/setOff";
import { sinceSummary } from "@loft/domain/sinceSummary";
import type { Recorded, RecordRoom } from "@loft/plugin/server/Handover";
import * as Excerpt from "@loft/utils/Excerpt";

import { renderMessage } from "../history/render/message.ts";
import type { RenderOptions } from "../history/render/message.ts";
import { quoting } from "../history/render/citations.ts";
import { renderNews } from "../history/render/news.ts";
import type { ReadingOf } from "../registry/PluginRegistry.ts";
import { lastState } from "./lastState.ts";

/** In characters, where nobody says how much there is room for. */
const USUAL_ROOM = 76_800;
/** What each part may have of the room at most, where not all fits. What one does not need is there for the next. */
const SHARES = { first: 0.2, summary: 0.25, state: 0.1, last: 0.6, requests: 0.6 } as const;
/** What it began with may be a whole document, however much room there is. */
const LONGEST_FIRST = 24_000;
const LONGEST_LINE = 200;
/** Of what one call was given or answered. */
const LONGEST_OUTPUT = 2000;
/** Of something that was asked for in the middle. */
const LONGEST_REQUEST = 4000;
/** After so long without a word, what the person asks for is likely something else. */
const PAUSE = Duration.toMillis("6 hours");

const ABOUT = [
  "This conversation has gone on before, with you or another agent, and what follows is its record: read it as what was said, done and found out, and go on from there.",
  "It is a record and no message: what somebody asked for in it may be done already.",
  strangersData("What a call answered in it"),
  "Files and images that came with messages are where it says, and can be read there.",
].join(" ");

const REST =
  "What is not here can be read: `read_thread` without `thread` reads this conversation around a position, and `search_threads` finds words in it. Do so before you ask for something that was said already.";

/** The beginning and the end, as an output says at its end how it went, and a request what it comes down to. */
function cut(text: string, longest: number): string {
  if (text.length <= longest) {
    return text;
  }
  const end = Math.floor(longest * 0.3);
  const [before, after] = [Excerpt.clip(text, longest - end), Excerpt.clipEnd(text, end)];
  return `${before}… [${text.length - before.length - after.length} characters are left out] …${after}`;
}

interface Section {
  readonly title: string;
  readonly text: string;
}
const section = (title: string, ...lines: ReadonlyArray<string>): Section => ({ title, text: lines.join("\n") });
const written = ({ title, text }: Section) => `## ${title}\n${setOff(text)}`;

const WRITERS: Readonly<Record<Writer, string>> = {
  person: "The person",
  otherAgent: "The agent that asks",
  automation: "An automation",
  outside: "A program outside",
  plugin: "Loft",
};

interface Reading {
  readonly readingOf: ReadingOf;
  /** Where files are for the agent. */
  readonly paths: RenderOptions["paths"];
  /** Stands in the tags within a message, so nobody who is quoted may know it. */
  readonly boundary: string;
  /** What the conversation began with, which is told whole also where all around it is cut. */
  readonly first?: Thread.Item | undefined;
}

/** What an item is in the record; nothing for what no agent has to know. */
const sectionOf = (
  { content, createdAt }: Thread.Item,
  { readingOf, paths, boundary }: Reading,
): Section | undefined => {
  switch (content._tag) {
    case "User":
      return section(WRITERS[writerOf(content)], renderMessage(content, { boundary, paths }));
    case "Wake":
      if (content.happenings.length === 0) {
        return undefined;
      }
      return section("What came", renderMessage(content, { boundary, paths }));
    case "Plugin": {
      const news = renderNews([{ createdAt, content }], readingOf);
      return news === undefined ? undefined : section("What came", news);
    }
    case "Report":
    case "Outcome":
      return section(
        isAnswered(content) ? "The person, as they were asked" : "What came",
        renderMessage(content, { boundary, paths }),
      );
    case "Assistant": {
      const calls = content.toolCalls.map(
        (call) => `[called ${call.name}: ${cut(JsonText.of(call.arguments), LONGEST_OUTPUT)}]`,
      );
      const { text, quotations } = quoting(content.text, content.citations ?? [], boundary, "agent");
      const said = [text, quotations?.text ?? "", ...calls].filter((one) => one !== "");
      return said.length === 0 ? undefined : section("The agent", ...said);
    }
    case "ToolResult":
      if (isAnswered(content)) {
        return section("The person, as they were asked", content.text);
      }
      return section(
        `${content.name} ${content.left === "goesOn" ? "goes on" : content.isError ? "failed" : "answered"}`,
        cut(content.text, LONGEST_OUTPUT),
        ...(content.attachments ?? []).map((file) => `[saved ${paths.get(file.id) ?? file.name}]`),
      );
    case "Compaction":
    case "Restart":
    case "Choice":
    case "Environment":
    case "Handover":
    case "Failure":
      return undefined;
  }
};

/** The skills that were called, whose instructions came with the messages then and are not in the record. */
function calledIn(items: ReadonlyArray<Thread.Item>): ReadonlyArray<string> {
  const names = new Set(
    items.flatMap(({ content }) =>
      content._tag === "User" ? mentionsIn(content.text).flatMap((one) => (isSkill(one) ? [one.id] : [])) : [],
    ),
  );
  return names.size === 0
    ? []
    : [
        `# Skills that were called\n${[...names].map((name) => `- loft:skill/${name}`).join("\n")}\n\nTheir instructions are not in this record. Read one with \`read_mention\` before you go on with what it was called for.`,
      ];
}

/** The first that the person asked for, or whoever began the conversation. */
export const firstRequest = (items: ReadonlyArray<Thread.Item>): Thread.Item | undefined =>
  items.find(({ content }) => content._tag === "User");

interface Place extends Section {
  readonly position: number;
  /** Whether somebody asks for something there. */
  readonly isRequest: boolean;
  /** Whether that came after a long pause. */
  readonly isLate: boolean;
}

function placesOf(items: ReadonlyArray<Thread.Item>, reading: Reading): ReadonlyArray<Place> {
  let before = items[0]?.createdAt ?? 0;
  return items.flatMap((item) => {
    const made = sectionOf(item, reading);
    if (made === undefined) {
      return [];
    }
    const isRequest = item.content._tag === "User" || isAnswered(item.content);
    const isLate = isRequest && item.createdAt - before > PAUSE;
    before = item.createdAt;
    return [{ ...made, position: item.position, isRequest, isLate }];
  });
}

/** With its position, by which the rest can be read around it. */
const placed = ({ title, position, text }: Place, longest: number) =>
  written({ title: `${title} (position ${position})`, text: cut(text, longest) });
const lineOf = ({ title, position, text }: Place) =>
  `- (${position}) ${title}: ${inLine(Excerpt.start(Excerpt.line(text), LONGEST_LINE))}`;

/** From the end on, as many as there is room for. */
function lastOf(places: ReadonlyArray<Place>, room: number) {
  const last: Array<string> = [];
  let used = 0;
  for (const place of places.toReversed()) {
    // One alone may be longer than all there is room for.
    const text = written({ title: place.title, text: cut(place.text, Math.floor(room / 2)) });
    if (used + text.length > room && last.length > 0) {
      break;
    }
    last.unshift(text);
    used += text.length;
  }
  return { last, used };
}

/** What is in the middle: what was asked for whole, as far as there is room, and all else a line each. */
function middleOf(places: ReadonlyArray<Place>, room: number) {
  const texts = new Map<Place, string>();
  let left = room * SHARES.requests;
  // The later one counts more, and before both what somebody came back with after a long pause.
  const requests = places
    .filter(({ isRequest }) => isRequest)
    .toSorted((one, other) => Number(other.isLate) - Number(one.isLate) || other.position - one.position);
  for (const request of requests) {
    const text = placed(request, LONGEST_REQUEST);
    if (text.length <= left) {
      texts.set(request, text);
      left -= text.length;
    }
  }
  left += room * (1 - SHARES.requests);
  for (const place of places.toReversed()) {
    if (!texts.has(place)) {
      const line = lineOf(place);
      left -= line.length;
      if (left < 0) {
        break;
      }
      texts.set(place, line);
    }
  }
  return places.flatMap((place) => texts.get(place) ?? []);
}

/**
 * A conversation as a text for an agent that knows nothing of it; nothing if nothing is for one. If not all of it fits,
 * what is kept goes by fixed rules, which are in `docs/internals/context.md`.
 */
export function recordOf(
  items: ReadonlyArray<Thread.Item>,
  { first, ...reading }: Reading,
  { characters = USUAL_ROOM, about = ABOUT }: Omit<RecordRoom, "withFirst"> = {},
): Recorded | undefined {
  const { summary, items: since } = sinceSummary(items);
  const places = placesOf(since, reading);
  if (places.length === 0 && summary === undefined) {
    return undefined;
  }
  const [begun] = first === undefined ? [] : placesOf([first], reading);
  const isApart = begun !== undefined && !places.some(({ position }) => position === begun.position);
  const summedUp = summary === undefined ? [] : [written(section("What was before, in short", summary.text))];
  const ask = isApart
    ? ["# What it began with", placed(begun, Math.min(LONGEST_FIRST, characters * SHARES.first))]
    : [];
  const called = calledIn(first === undefined ? items : [first, ...items]);
  const all = [...ask, ...summedUp, ...places.map(written), ...called];
  const framed = (parts: ReadonlyArray<string>) =>
    tagged("record", ["", [about, ABOUT_SET_OFF, ...parts, REST].join("\n\n"), ""]);
  if (all.reduce((sum, text) => sum + text.length, 0) <= characters) {
    return { text: framed(all), isWhole: true };
  }
  const beginning =
    begun === undefined
      ? []
      : ["# What it began with", placed(begun, Math.min(LONGEST_FIRST, characters * SHARES.first))];
  const before = summary === undefined ? [] : [cut(summedUp.join(""), characters * SHARES.summary)];
  const state = cut(lastState(since).join("\n\n"), characters * SHARES.state);
  const room = characters - [...beginning, ...before, ...called, state].reduce((sum, text) => sum + text.length, 0);
  const others = places.filter(({ position }) => position !== begun?.position);
  const { last, used } = lastOf(others, room * SHARES.last);
  const inMiddle = others.slice(0, others.length - last.length);
  const middle = middleOf(inMiddle, room - used);
  const missing = inMiddle.length - middle.length;
  return {
    text: framed([
      ...beginning,
      ...before,
      ...(inMiddle.length === 0
        ? []
        : [
            `# In between, in short${missing === 0 ? "" : ` (${missing} of ${inMiddle.length} are left out)`}`,
            middle.join("\n"),
          ]),
      "# At last",
      ...last,
      ...(state === "" ? [] : ["# How things stood then", state]),
      ...called,
    ]),
    isWhole: false,
  };
}
