import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { cardOf } from "./cardOf.ts";

const answer = (text: string, more: Partial<Thread.AssistantItem> = {}): Thread.ItemContent => ({
  _tag: "Assistant",
  text,
  thinking: "",
  toolCalls: [],
  error: null,
  ...more,
});
const calling = (...names: ReadonlyArray<string>) =>
  answer("", { toolCalls: names.map((name) => ({ callId: CallId.make(name), name, arguments: {} })) });
const result = (name: string): Thread.ItemContent => ({
  _tag: "ToolResult",
  callId: CallId.make(name),
  name,
  text: "",
  isError: false,
});
const turn = (state: Thread.TurnState, ...items: ReadonlyArray<Thread.ItemContent>): Thread.Turn => ({
  ordinal: 1,
  first: 1,
  state,
  startedAt: 5000,
  endedAt: state === "running" ? null : 9000,
  usage: {},
  isShared: false,
  context: null,
  items: items.map((content, index) => ({ position: index + 1, createdAt: 0, content, parts: [] })),
});

it("shows the beginning of what was said last, and none of the calls of an agent that rests", () => {
  const card = cardOf([turn("done", answer("High water is at six."), calling("look"), result("look"), answer(" "))]);
  expect(card).toEqual({
    worksSince: null,
    said: { text: "High water is at six.", isError: false, isSentOut: false },
    calls: [],
  });
  expect(cardOf([turn("done", answer("x".repeat(5000)))]).said?.text.length).toBeLessThan(700);
});

const saidBy = (text: string, more: Partial<Thread.AssistantItem> = {}) =>
  cardOf([turn("done", answer("I look at it."), answer(text, more))]).said;

it("shows the words of a reply without its tag, and that they went to a chat", () => {
  expect(saidBy('<reply to="harbour-18" on="274">At six.</reply>')).toEqual({
    text: "At six.",
    isError: false,
    isSentOut: true,
  });
  expect(saidBy('<reply to="nobody"/>')).toMatchObject({ text: "No reply needed", isSentOut: false });
  // One without a word says nothing, and what was said before does.
  expect(saidBy('<reply to="harbour-18"></reply>')).toMatchObject({ text: "I look at it.", isSentOut: false });
  expect(saidBy('At six. <reply to="harb', { stopped: true })?.text).toBe("At six.");
});

it("takes the tags out before it cuts", () => {
  const long = `${"x".repeat(590)} <reply to="harbour-18" on="274">At six.</reply>`;
  expect(cardOf([turn("done", answer(long))]).said?.text).toMatch(/^x{590}\s+At six\.$/);
  const [first] = turn("done", answer('At six. <reply to="harb')).items;
  const cut =
    first === undefined
      ? []
      : [{ ...first, parts: [{ path: "/text", mediaType: "text/plain", size: 9000, count: null }] }];
  expect(cardOf([{ ...turn("done"), items: cut }]).said?.text).toBe("At six.");
});

it("shows why it failed", () => {
  const card = cardOf([turn("failed", answer("I look at it."), answer("", { error: "The model is away" }))]);
  expect(card.said).toEqual({ text: "The model is away", isError: true, isSentOut: false });
});

it("shows the last three calls of one that works, and what it said in the turn before", () => {
  const card = cardOf([
    turn("done", answer("High water is at six.")),
    turn("running", calling("one", "two"), result("one"), result("two"), calling("three", "four"), result("four")),
  ]);
  expect(card.worksSince).toBe(5000);
  expect(card.said?.text).toBe("High water is at six.");
  expect(card.calls.map(({ call, isDone }) => [call.name, isDone])).toEqual([
    ["two", true],
    ["three", false],
    ["four", true],
  ]);
});

it("shows nothing of a thread in which nothing was said", () => {
  expect(cardOf([])).toEqual({ worksSince: null, said: null, calls: [] });
});
