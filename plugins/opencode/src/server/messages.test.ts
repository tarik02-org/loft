import { ModelId } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import type { Assistant, Message, Tokens, ToolPart } from "./api.ts";
import { callsOver, namesIn, readMessages, runningIn } from "./messages.ts";

const MODEL = ModelId.make("boat/opus");
const TOKENS: Tokens = { input: 10, output: 2, reasoning: 3, cache: { read: 4, write: 5 } };
const USED = { input: 10, output: 5, cacheRead: 4, cacheWrite: 5, cost: null };
const DOUBLE = { input: 20, output: 10, cacheRead: 8, cacheWrite: 10, cost: null };

const user = (id: string): Message => ({ type: "user", id });
const idle = (id: string, outcome = "succeeded"): Message => ({ type: "idle", id, outcome });
const text = (words: string) => ({ type: "text" as const, text: words });
const tool = (id: string, status: string, more: Partial<ToolPart["state"]> = {}): ToolPart => ({
  type: "tool",
  id,
  name: "loft_echo",
  state: { status, input: { of: "pears" }, ...more },
});
const DONE = { created: 1, streamed: 5, completed: 9 };
const assistant = (id: string, content: Assistant["content"], more: Partial<Assistant> = {}): Assistant => ({
  type: "assistant",
  id,
  time: DONE,
  content,
  finish: "stop",
  tokens: TOKENS,
  ...more,
});
const read = (
  messages: ReadonlyArray<Message>,
  { heard = [], last }: { readonly heard?: ReadonlyArray<string>; readonly last?: string } = {},
) =>
  readMessages(messages, {
    model: MODEL,
    messageOf: (one) => (one.startsWith("mine-") ? one.slice(5) : undefined),
    isHeard: (one) => heard.includes(one),
    last,
  });
/** What was told, in short. */
const story = (messages: ReadonlyArray<Message>, options?: Parameters<typeof read>[1]) =>
  read(messages, options).events.map((event) =>
    event._tag === "Item"
      ? event.content._tag === "Assistant"
        ? `${event.nativeId}: ${event.content.text}${event.content.toolCalls.map(({ name }) => ` ${name}`).join("")}`
        : `${event.nativeId}: ${event.content.text}`
      : event._tag,
  );

it("tells a turn from what the person said to its end, with what it took", () => {
  const { events, end, works } = read([
    user("mine-m1"),
    assistant("a", [{ type: "reasoning", text: "Hm." }, text("Hello"), text("there")]),
    idle("i"),
    user("mine-m2"),
  ]);
  expect(events).toEqual([
    { _tag: "Taken", messageId: "m1", nativeId: "mine-m1" },
    {
      _tag: "Item",
      nativeId: "a",
      content: { _tag: "Assistant", text: "Hello\n\nthere", thinking: "Hm.", toolCalls: [], error: null },
    },
  ]);
  // The rest is read once this end is told.
  expect(end).toEqual({
    message: "i",
    outcome: "succeeded",
    trouble: undefined,
    used: { models: { [MODEL]: USED }, context: 24 },
  });
  expect([...works]).toEqual([["a", { _tag: "ModelCall", model: MODEL, from: 1, to: 5, outcome: "stop", used: USED }]]);
});

it("says nothing of messages that are not Loft's, and of an answer that still comes", () => {
  expect(story([user("theirs"), assistant("a", [text("Hel")], { time: { created: 1 } })])).toEqual([]);
  // Something follows it, so it was cut off.
  expect(story([assistant("a", [text("Hel")], { time: { created: 1 } }), user("mine-m2")])).toEqual([
    "a: Hel",
    "Taken",
  ]);
});

it("tells of calls once Loft has heard of all of them, and of their results once these are there", () => {
  const time = { created: 1, streamed: 5 };
  const both = assistant(
    "a",
    [tool("c1", "completed", { content: [{ text: "one" }, {}, { text: "two" }] }), tool("c2", "running")],
    {
      time,
    },
  );
  expect(story([both])).toEqual([]);
  expect(story([both], { heard: ["c2"] })).toEqual(["a:  echo echo", "result:c1: one\ntwo"]);
  expect(read([both], { heard: ["c2"] }).events[0]).toMatchObject({
    content: { toolCalls: [{ callId: "c1", name: "echo", arguments: { of: "pears" } }, { callId: "c2" }] },
  });
  // Its tokens come with the end of its calls, and are told with what comes next.
  const { events, end } = read([assistant("a", [tool("c1", "completed")]), assistant("b", [text("So")]), idle("i")]);
  expect(events[2]).toMatchObject({ nativeId: "b", used: { models: { [MODEL]: USED }, context: 24 } });
  expect(end?.used).toEqual({ models: { [MODEL]: USED }, context: 24 });
});

it("says why a call failed, and that one was stopped", () => {
  const { events } = read([
    assistant("a", [
      tool("c1", "error", { error: { type: "tool", message: "No luck" } }),
      tool("c2", "error", { error: { type: "aborted", message: "Aborted" }, content: [{ text: "half" }] }),
    ]),
  ]);
  expect(events.slice(1)).toMatchObject([
    { content: { text: "No luck", isError: true } },
    { content: { text: "", isError: true, stopped: true } },
  ]);
  expect(events[1]).not.toHaveProperty("content.stopped");
});

it("has what went wrong in the last step, and counts a request that failed as none that is over", () => {
  const error = { type: "provider.auth", message: "Who are you" };
  const { end, events, works } = read([assistant("a", [], { error }), idle("i", "failed")]);
  expect(end).toMatchObject({ outcome: "failed", trouble: error });
  expect([events, works.size]).toEqual([[], 0]);
  const later = read([assistant("a", [], { error }), assistant("b", [text("Now")]), idle("i")]);
  expect(later.end?.trouble).toBeUndefined();
  const stopped = read([assistant("a", [text("Hel")], { error: { type: "aborted", message: "" } }), idle("i")]);
  expect(stopped.events[0]).toMatchObject({ content: { text: "Hel", stopped: true } });
});

it("leaves out what the model still said behind the call that ended the turn, and counts it", () => {
  const { events, end } = read(
    [
      assistant("a", [tool("c1", "completed")]),
      assistant("b", [text("One more thing"), tool("c2", "completed")]),
      idle("i", "interrupted"),
    ],
    { last: "c1" },
  );
  expect(events.map((event) => "nativeId" in event && event.nativeId)).toEqual(["a", "result:c1"]);
  expect(end?.used).toEqual({ models: { [MODEL]: DOUBLE }, context: 24 });
});

const summary = (status: string): Message => ({ type: "compaction", id: "s", status, summary: "In short" });
it("tells of a summary once it is done", () => {
  expect(read([summary("running")]).events).toEqual([]);
  expect(read([assistant("a", [text("x")]), summary("completed")]).events[1]).toEqual({
    _tag: "Compacted",
    nativeId: "s",
    summary: "In short",
    used: { models: { [MODEL]: USED }, context: 24 },
  });
});

it("knows which calls wait, which are over, and what of a conversation is there for good", () => {
  const messages = [
    user("u"),
    assistant("a", [
      tool("c1", "completed"),
      tool("c2", "error"),
      tool("c3", "running"),
      tool("c4", "streaming", { input: '{"of":' }),
      { ...tool("c5", "running", { input: "" }), name: "bash" },
    ]),
  ];
  expect(callsOver(messages)).toEqual(["c1", "c2"]);
  expect(namesIn(messages)).toEqual(["u", "a", "result:c1", "result:c2"]);
  expect(runningIn(messages)).toEqual([
    { id: "c3", name: "echo", input: { of: "pears" } },
    { id: "c5", name: "bash", input: {} },
  ]);
});
