import { isMessage } from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";
import { isShownToModels } from "@loft/domain/Attachment";
import { isList, isObject, putParts } from "@loft/domain/itemParts";
import { withPlainMentions } from "@loft/domain/Mention";
import type * as Thread from "@loft/domain/Thread";
import { ConversationKind } from "@loft/domain/ThreadContext";
import type { ConversationShare, IncomingFrom, Piece, PieceName, PieceText } from "@loft/domain/ThreadContext";
import { wordsSaid } from "@loft/domain/wordsSaid";
import * as Excerpt from "@loft/utils/Excerpt";
import type * as Schema from "effect/Schema";

import { pathsOf } from "../files/attachmentPaths.ts";
import type { PluginNews } from "../history/History.ts";
import { boundaryOf, partsOfMessage } from "../history/render/message.ts";
import type { RenderOptions } from "../history/render/message.ts";
import { newsOf } from "../history/render/news.ts";
import type { ReadingOf } from "../registry/PluginRegistry.ts";

// What a conversation is made of for the agent, one by one, with sizes. Of answers and results the heads of items are
// enough, as these say how long the rest is. Messages have to be whole.

/** How much of a text is told of it, in characters, and of a text that a call was given. */
const WORDS = 200;
/** How many of a list. */
const MANY = 10;

/** As long as each is: for a size it does not matter which. */
const ANY_BOUNDARY = boundaryOf("00000000");

const encoder = new TextEncoder();
const bytesOf = (text: string) => encoder.encode(text).length;

/** What an engine tells has long texts that nobody needs for its size. */
export const isFromEngine = ({ _tag }: Thread.ItemContent): boolean =>
  _tag === "Assistant" || _tag === "ToolResult" || _tag === "Compaction";

/** Of a text in an item, of which the head may have only the beginning. */
export const wholeSize = ({ parts }: Pick<Thread.ItemHead, "parts">, path: string, text: string): number =>
  parts.find((part) => part.path === path)?.size ?? bytesOf(text);

const wordsOf = (text: string) => Excerpt.clip(text.trim(), WORDS);

const shortened = (value: Schema.Json): Schema.Json =>
  typeof value === "string"
    ? Excerpt.clip(value, WORDS)
    : isList(value)
      ? value.slice(0, MANY).map(shortened)
      : isObject(value)
        ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, shortened(one)]))
        : value;

const givenTo = ({ name, arguments: given }: Thread.ToolCall) => `${name}${JsonText.of(given)}`;

/** A call with its arguments. What is cut is counted as it is stored, without the signs that JSON puts into it. */
function callSize(call: Thread.ToolCall, index: number, { parts }: Pick<Thread.ItemHead, "parts">): number {
  const path = `/toolCalls/${index}/arguments`;
  const long = parts.filter((part) => part.path.startsWith(`${path}/`));
  const nothing = new Map(long.map((part) => [part.path, { mediaType: "text/plain", text: "" }]));
  return (
    bytesOf(call.name) +
    bytesOf(JsonText.of(putParts(call.arguments, nothing, path))) +
    long.reduce((sum, { size }) => sum + size, 0)
  );
}

/** A message as an agent has it, with what plugins had put into the thread and was told with it. */
function readMessage(
  content: Thread.MessageItem,
  news: ReadonlyArray<PluginNews>,
  { readingOf, ...options }: RenderOptions & { readonly readingOf: ReadingOf },
): PieceText {
  const { text, beside } = partsOfMessage(content, options);
  const events = newsOf(news, readingOf);
  return {
    text,
    beside: [...beside, ...(events === undefined ? [] : [{ kind: "events" as const, ...events }])],
  };
}

const fromOf = (content: Thread.MessageItem): IncomingFrom | undefined => {
  switch (content._tag) {
    case "User":
      return content.from;
    case "Report":
      return content.isThread === true ? "agent" : content.project === undefined ? "subagent" : "project";
    case "Outcome":
      return "outcome";
    case "Wake":
      return "woken";
    case "Restart":
      return "restart";
  }
};

/** How a message is told from others, for a person. */
function wordsOfMessage(content: Thread.MessageItem, news: ReadonlyArray<PluginNews>): string {
  switch (content._tag) {
    case "User": {
      const { text, captures = [], attachments = [] } = content;
      return text.trim() === "" ? (captures[0]?.title ?? attachments[0]?.name ?? "") : withPlainMentions(text);
    }
    case "Report":
      return content.title;
    case "Outcome":
      return content.name;
    case "Wake": {
      const [first] = content.happenings;
      return first === undefined
        ? (news[0]?.content.text ?? "")
        : first._tag === "Emitted" || first._tag === "Sandbox"
          ? first.text
          : `${first.server}/${first.event}`;
    }
    case "Restart":
      return "";
  }
}

interface PiecesOptions {
  /** What was put into the thread before these items, and is told with the next message. */
  readonly untold: ReadonlyArray<PluginNews>;
  /** The position from which on the agent has the conversation as it was. */
  readonly first: number;
  readonly readingOf: ReadingOf;
}

function piecesOfMessage(
  { position, createdAt: at }: Thread.ItemHead,
  content: Thread.MessageItem,
  news: ReadonlyArray<PluginNews>,
  { first, readingOf }: Pick<PiecesOptions, "first" | "readingOf">,
): ReadonlyArray<Piece> {
  const files = content._tag === "User" || content._tag === "Report" ? (content.attachments ?? []) : [];
  const { text, beside } = readMessage(content, news, {
    boundary: ANY_BOUNDARY,
    paths: pathsOf(files.map((file) => ({ ...file, seenOn: null }))),
    readingOf,
  });
  if (text === "" && beside.length === 0) {
    return [];
  }
  const from = fromOf(content);
  const isHere = position >= first;
  const sizes = beside.map((one) => ({ kind: one.kind, count: one.count, size: bytesOf(one.text) }));
  const isWoken = content._tag === "Wake";
  const place: Piece["place"] =
    isWoken && content.happenings.length > 0
      ? { _tag: "Happening", position, index: 0 }
      : // The thread shows what woke it, and not that it did.
        { _tag: "Text", position: isWoken ? (news[0]?.position ?? position) : position };
  return [
    {
      kind: from === undefined ? "person" : "incoming",
      position,
      index: 0,
      size: bytesOf(text) + sizes.reduce((sum, { size }) => sum + size, 0),
      at,
      place,
      words: wordsOf(wordsOfMessage(content, news)),
      ...(from === undefined ? {} : { from }),
      beside: sizes,
      isHere,
    },
    ...files.filter(isShownToModels).map(({ name }, index) => ({
      kind: "image" as const,
      position,
      index,
      size: null,
      at,
      place,
      words: name,
      beside: [],
      isHere,
    })),
  ];
}

function piecesOfEngine(item: Thread.ItemHead, first: number): ReadonlyArray<Piece> {
  const { position, createdAt: at, content, parts } = item;
  const isHere = position >= first;
  const about = { position, index: 0, at, beside: [], isHere };
  if (content._tag === "ToolResult") {
    const { callId, name, text, isError } = content;
    return text === ""
      ? []
      : [
          {
            ...about,
            kind: "result",
            size: wholeSize(item, "/text", text),
            place: { _tag: "Call", position, callId },
            words: wordsOf(text),
            tool: name,
            isError,
          },
        ];
  }
  if (content._tag !== "Assistant") {
    return [];
  }
  const { thinking, text, toolCalls } = content;
  return [
    ...(thinking === ""
      ? []
      : [
          {
            ...about,
            kind: "thinking" as const,
            size: wholeSize(item, "/thinking", thinking),
            place: { _tag: "Thought" as const, position },
            words: wordsOf(thinking),
          },
        ]),
    ...(text === ""
      ? []
      : [
          {
            ...about,
            kind: "answer" as const,
            size: wholeSize(item, "/text", text),
            place: { _tag: "Text" as const, position },
            words: wordsOf(withPlainMentions(wordsSaid(text, !parts.some(({ path }) => path === "/text")))),
          },
        ]),
    ...toolCalls.map((call, index) => ({
      kind: "call" as const,
      position,
      index,
      at,
      beside: [],
      isHere,
      size: callSize(call, index, item),
      place: { _tag: "Call" as const, position, callId: call.callId },
      words: "",
      tool: call.name,
      arguments: Object.fromEntries(Object.entries(call.arguments).map(([key, value]) => [key, shortened(value)])),
    })),
  ];
}

/** What items are made of, in their order, and what no message has told yet. Messages have to be whole. */
export function piecesOf(items: ReadonlyArray<Thread.ItemHead>, options: PiecesOptions) {
  let waiting = options.untold;
  const pieces = items.flatMap((item): ReadonlyArray<Piece> => {
    const { position, createdAt, content } = item;
    if (content._tag === "Plugin") {
      waiting = [...waiting, { position, createdAt, content }];
      return [];
    }
    if (content._tag === "Handover") {
      // The session that goes on was told of it with all else that was before.
      waiting = [];
      return [];
    }
    if (!isMessage(content)) {
      return piecesOfEngine(item, options.first);
    }
    const news = waiting;
    waiting = [];
    return piecesOfMessage(item, content, news, options);
  });
  return { pieces, untold: waiting };
}

/** What the agent has of a piece; nothing if the item has no such one. `news` came with it, if it is a message. */
export function readPiece(
  content: Thread.ItemContent,
  { kind, index }: Pick<PieceName, "kind" | "index">,
  news: ReadonlyArray<PluginNews>,
  options: RenderOptions & { readonly readingOf: ReadingOf },
): PieceText | undefined {
  if (isMessage(content)) {
    return kind === "person" || kind === "incoming" ? readMessage(content, news, options) : undefined;
  }
  const call = content._tag === "Assistant" ? content.toolCalls[index] : undefined;
  const text =
    content._tag === "ToolResult" && kind === "result"
      ? content.text
      : content._tag !== "Assistant"
        ? undefined
        : kind === "answer"
          ? content.text
          : kind === "thinking"
            ? content.thinking
            : kind === "call" && call !== undefined
              ? givenTo(call)
              : undefined;
  return text === undefined ? undefined : { text, beside: [] };
}

/** What the agent has of each kind, together. */
export function sharesOf(pieces: ReadonlyArray<Piece>): ReadonlyArray<ConversationShare> {
  const byKind = Map.groupBy(
    pieces.filter(({ isHere }) => isHere),
    ({ kind }) => kind,
  );
  return ConversationKind.literals.flatMap((kind) => {
    const all = byKind.get(kind) ?? [];
    const size = kind === "image" ? null : all.reduce((sum, piece) => sum + (piece.size ?? 0), 0);
    return all.length === 0 ? [] : [{ kind, count: all.length, size }];
  });
}
