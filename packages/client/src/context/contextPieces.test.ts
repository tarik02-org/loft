import type * as Schema from "effect/Schema";
import { CallId } from "@loft/domain/CallId";
import type { ContextPart, Piece } from "@loft/domain/ThreadContext";
import { expect, it } from "vite-plus/test";

import { groupsOf } from "#/context/contextParts.ts";
import { entriesOf, ordered, tokensOf, withParts } from "#/context/contextPieces.ts";
import type { Entry } from "#/context/contextPieces.ts";

const piece = (more: Partial<Piece> & Pick<Piece, "position" | "kind">): Piece => ({
  index: 0,
  size: 40,
  at: more.position * 1000,
  place: { _tag: "Text", position: more.position },
  words: "",
  beside: [],
  isHere: true,
  ...more,
});
const call = (position: number, callId: string, tool: string, args: Schema.JsonObject, more?: Partial<Piece>) =>
  piece({
    position,
    kind: "call",
    place: { _tag: "Call", position, callId: CallId.make(callId) },
    tool,
    arguments: args,
    ...more,
  });
const result = (position: number, callId: string, tool: string, more?: Partial<Piece>) =>
  piece({
    position,
    kind: "result",
    place: { _tag: "Call", position, callId: CallId.make(callId) },
    tool,
    isError: false,
    ...more,
  });
const part = (more: Partial<ContextPart>): ContextPart => ({
  place: "message",
  id: "teller/weather",
  source: { kind: "plugin", name: "Teller" },
  title: "Weather",
  size: 400,
  state: "here",
  problem: null,
  handover: null,
  toldAt: 2500,
  ...more,
});
const titles = (entries: ReadonlyArray<Entry>) => entries.map(({ title }) => title);

it("calls what an agent did as the thread does, and a result as its call", () => {
  const entries = entriesOf([
    piece({ position: 1, kind: "person", words: "## Look at **this**\nplease" }),
    call(2, "a", "read", { path: "src/main.ts" }),
    call(2, "b", "bash", { command: "ls", description: "List the files" }, { index: 1 }),
    result(3, "a", "read"),
    result(4, "b", "bash", { isError: true }),
    result(5, "gone", "issues__list"),
  ]);
  expect(titles(entries)).toEqual([
    "Look at this please",
    "Read src/main.ts",
    "Failed · List the files",
    "Read src/main.ts",
    "Failed · List the files",
    "issues · list",
  ]);
  expect(entries.map(({ who }) => who)).toEqual(["You", "Call", "Call", "Result", "Result", "Result"]);
});

it("says who wrote, and what came with a message", () => {
  const [first, second, image] = entriesOf([
    piece({
      position: 1,
      kind: "person",
      words: "Why?",
      beside: [
        { kind: "quotations", count: 2, size: 8 },
        { kind: "files", count: 1, size: 8 },
      ],
    }),
    piece({ position: 2, kind: "incoming", from: "restart" }),
    piece({ position: 3, kind: "image", size: null, words: "shot.png" }),
  ]);
  expect(first).toMatchObject({ who: "You", beside: "2 quotations, 1 file" });
  expect(second).toMatchObject({ title: "Loft was restarted", who: "Loft" });
  // There is nothing to read of an image, and nobody knows its size.
  expect(image).toMatchObject({ title: "shot.png", size: undefined, piece: undefined });
});

it("has the largest first, those of the same size as they came, and those of no known size last", () => {
  const entries = entriesOf([
    piece({ position: 1, kind: "person", words: "small", size: 4 }),
    piece({ position: 2, kind: "image", words: "image", size: null }),
    piece({ position: 3, kind: "answer", words: "large", size: 4000 }),
    piece({ position: 4, kind: "person", words: "as small", size: 4 }),
  ]);
  expect(titles(ordered(entries, "size"))).toEqual(["large", "small", "as small", "image"]);
  expect(titles(ordered(entries, "time"))).toEqual(["small", "image", "large", "as small"]);
});

it("is as large as the conversation is, with what is counted to it and was not said", () => {
  const pieces = [
    piece({ position: 1, kind: "person", words: "hello", size: 81 }),
    piece({ position: 3, kind: "answer", words: "hi", size: 61 }),
    piece({ position: 4, kind: "answer", words: "there", size: 61 }),
  ];
  const conversation = groupsOf({
    parts: [
      part({}),
      part({ place: "summary", id: "summary", title: "Summary", toldAt: 0 }),
      part({ place: "beginning", id: "loft/record", title: "Record", toldAt: 0 }),
      part({ id: "x", size: 0 }),
    ],
    conversation: [
      { kind: "person", count: 1, size: 81 },
      { kind: "answer", count: 2, size: 122 },
    ],
    summedUp: 4,
    pendingInstructions: null,
  }).find(({ name }) => name === "Messages");
  const entries = withParts(entriesOf(pieces), conversation?.rows ?? []);
  expect(titles(entries)).toEqual(["Record", "Summary", "hello", "Weather", "hi", "there"]);
  expect(entries[0]).toMatchObject({ who: "Handed over", leads: { part: "beginning/loft/record" } });
  expect(tokensOf(entries)).toBe(conversation?.tokens);
  expect(entries[3]?.leads).toEqual({ part: "message/teller/weather" });
});
