import { CallId } from "@loft/domain/CallId";
import { expect, it } from "vite-plus/test";

import { makeAnswerBuffer } from "./answerBuffer.ts";
import type { Assistant } from "./said.ts";

type Block = Assistant["message"]["content"][number];
const text = (words: string): Block => ({ type: "text", text: words });
const thinking = (words: string): Block => ({ type: "thinking", thinking: words });
const call = (id: string): Block => ({ type: "tool_use", id, name: "mcp__loft__echo", input: { of: "pears" } });
const line = (uuid: string, answer: string, content: ReadonlyArray<Block>, aborted?: true): Assistant => ({
  type: "assistant",
  uuid,
  message: { id: answer, content },
  ...(aborted === undefined ? {} : { aborted }),
});
const said = (words: string, more: object = {}) => ({
  _tag: "Assistant",
  text: words,
  thinking: "",
  toolCalls: [],
  error: null,
  ...more,
});

it("puts an answer together from its lines, by the name of the last one, once something else comes", () => {
  const buffer = makeAnswerBuffer();
  expect(buffer.line(line("1", "a", [thinking("Hm.")]))).toEqual([]);
  expect(buffer.line(line("2", "a", [text("Hello ")]))).toEqual([]);
  expect(buffer.line(line("3", "a", [text("there")]))).toEqual([]);
  expect(buffer.line(line("4", "b", [text("Next")]))).toEqual([
    { uuid: "3", content: said("Hello there", { thinking: "Hm." }) },
  ]);
  expect(buffer.finish()).toEqual([{ uuid: "4", content: said("Next") }]);
  expect(buffer.finish()).toEqual([]);
});

it("is told up to its calls at once, by Loft's names of the tools", () => {
  const buffer = makeAnswerBuffer();
  buffer.line(line("1", "a", [text("Look:")]));
  const toolCalls = [{ callId: "c1", name: "echo", arguments: { of: "pears" } }];
  expect(buffer.line(line("2", "a", [call("c1")]))).toEqual([{ uuid: "2", content: said("Look:", { toolCalls }) }]);
  // Another call of the same answer is one more thing that was said.
  expect(buffer.line(line("3", "a", [call("c2")]))).toMatchObject([{ uuid: "3", content: { text: "" } }]);
  expect(buffer.resultOf(CallId.make("c1"))).toBe("echo");
  expect(buffer.resultOf(CallId.make("c1"))).toBe("");
  expect(buffer.giveUpCalls()).toEqual([{ callId: "c2", name: "echo" }]);
  expect(buffer.giveUpCalls()).toEqual([]);
});

it("shows what comes in beside what was said, and nothing twice", () => {
  const buffer = makeAnswerBuffer();
  expect(buffer.partial()).toBeNull();
  buffer.grows({ thinking: "H" });
  buffer.grows({ thinking: "m" });
  expect(buffer.partial()).toEqual(said("", { thinking: "Hm" }));
  buffer.line(line("1", "a", [thinking("Hm.")]));
  expect(buffer.partial()).toEqual(said("", { thinking: "Hm." }));
  buffer.grows({ text: "Hel" });
  expect(buffer.partial()).toEqual(said("Hel", { thinking: "Hm." }));
  buffer.blockEnded();
  expect(buffer.partial()).toEqual(said("", { thinking: "Hm." }));
});

it("forgets what was said in vain as the connection broke", () => {
  const buffer = makeAnswerBuffer();
  buffer.line(line("1", "a", [text("Hel")]));
  buffer.grows({ text: "lo" });
  buffer.beginsAnew();
  expect(buffer.partial()).toBeNull();
  buffer.line(line("2", "b", [text("Hello")]));
  expect(buffer.finish()).toEqual([{ uuid: "2", content: said("Hello") }]);
});

it("keeps what was said of an answer that a person stopped, and nothing of an empty one", () => {
  const buffer = makeAnswerBuffer();
  expect(buffer.line(line("1", "a", [text("Hel")], true))).toEqual([
    { uuid: "1", content: said("Hel", { stopped: true }) },
  ]);
  buffer.line(line("2", "b", [text("Once")]));
  expect(buffer.finish(true)).toEqual([{ uuid: "2", content: said("Once", { stopped: true }) }]);
  expect(buffer.line(line("3", "c", [text("")], true))).toEqual([]);
});

const ofOpus = (one: Assistant): Assistant => ({ ...one, message: { ...one.message, model: "claude-opus-5-6" } });

it("has a call wait for what went to thinking only where that tells what stands before it", () => {
  const buffer = makeAnswerBuffer();
  buffer.beginsAnew();
  buffer.line(ofOpus(line("1", "a", [thinking("I look at the log.")])));
  expect(buffer.partial()).toEqual(said("", { thinking: "I look at the log." }));
  expect(buffer.line(ofOpus(line("2", "a", [call("c1")])))).toEqual([]);
  expect(buffer.took(0)).toMatchObject([{ uuid: "2", content: { text: "I look at the log.", thinking: "" } }]);
  expect(buffer.finish()).toEqual([]);

  buffer.beginsAnew();
  buffer.line(ofOpus(line("3", "b", [thinking("Hm.")])));
  buffer.line(ofOpus(line("4", "b", [thinking("I look.")])));
  expect(buffer.line(ofOpus(line("5", "b", [call("c2")])))).toMatchObject([
    { uuid: "5", content: { text: "I look.", thinking: "Hm." } },
  ]);
});

it("has no call wait for another one, nor lose it as the connection breaks", () => {
  const buffer = makeAnswerBuffer();
  const waits = (id: string) => {
    buffer.beginsAnew();
    buffer.line(ofOpus(line(`${id}1`, id, [thinking("I look.")])));
    expect(buffer.line(ofOpus(line(`${id}2`, id, [call(id)])))).toEqual([]);
  };
  const asThought = [{ content: { text: "", thinking: "I look.", toolCalls: [{}] } }];
  waits("a");
  expect(buffer.letGo()).toMatchObject(asThought);
  waits("b");
  expect(buffer.beginsAnew()).toMatchObject(asThought);
  waits("c");
  expect(buffer.finish(true)).toMatchObject(asThought);
});

it("takes what went to thinking in one answer for no other, of those that were kept", () => {
  const buffer = makeAnswerBuffer();
  buffer.line(ofOpus(line("1", "a", [thinking("I look.")])));
  buffer.line(ofOpus(line("2", "a", [call("c1")])));
  expect(buffer.took(0)).toMatchObject([{ content: { text: "I look." } }]);
  buffer.line(ofOpus(line("3", "b", [thinking("Hm.")])));
  buffer.line(ofOpus(line("4", "b", [call("c2")])));
  expect(buffer.finish()).toMatchObject([{ content: { text: "", thinking: "Hm." } }]);
});
