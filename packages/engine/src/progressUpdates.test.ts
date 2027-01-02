import { expect, it } from "vite-plus/test";

import { needsTokens, wordsIn } from "./progressUpdates.ts";
import type { Part } from "./progressUpdates.ts";

const OPUS = "claude-opus-5-6";
const thought = (words: string): Part => ({ _tag: "Thought", words });
const text = (words: string): Part => ({ _tag: "Text", words });
const call = (name = "bash"): Part => ({ _tag: "Call", name });

it("takes the last of two blocks before a call for the agent's words", () => {
  const parts = [thought("Hm."), thought("The tide is high. I look at the log."), call()];
  expect(wordsIn(parts, { model: OPUS, thinkingTokens: 40 })).toEqual({
    text: "The tide is high. I look at the log.",
    thinking: "Hm.",
  });
  expect(needsTokens(parts, { model: OPUS })).toBe(false);
});

it("takes a block alone for the agent's words only once nothing went to thinking", () => {
  const parts = [thought("I look at the log."), call()];
  expect(needsTokens(parts, { model: OPUS })).toBe(true);
  expect(wordsIn(parts, { model: OPUS })).toEqual({ text: "", thinking: "I look at the log." });
  expect(wordsIn(parts, { model: OPUS, thinkingTokens: 7 })).toEqual({ text: "", thinking: "I look at the log." });
  expect(wordsIn(parts, { model: OPUS, thinkingTokens: 0 })).toEqual({ text: "I look at the log.", thinking: "" });
});

it("leaves a thought what stands before no call, before one with which the agent speaks, or is of another model", () => {
  const cut = "This part of the response was interrupted before it finished.";
  for (const [parts, model] of [
    [[call(), thought("Hm."), thought(cut)], OPUS],
    [[thought("Hm."), thought("It is done."), call("finish")], OPUS],
    [[thought("Hm."), thought("I look."), call("say")], OPUS],
    [[thought("Hm."), thought("I look."), call()], "claude-haiku-4-5-20251001"],
    [[thought("Hm."), thought("I look."), call()], "claude-opus-4-8"],
    [[thought("Hm."), thought("I look."), call()], "gpt-6.3-astra"],
  ] as const) {
    expect(wordsIn(parts, { model, thinkingTokens: 0 }).text).toBe("");
    expect(needsTokens(parts, { model })).toBe(false);
  }
});

it("sets an update apart from text beside it, and leaves the pieces of a text as they came", () => {
  const parts = [text("On"), text("e."), thought("Hm."), thought("Two."), call()];
  expect(wordsIn(parts, { model: OPUS })).toEqual({ text: "One.\n\nTwo.", thinking: "Hm." });
});
