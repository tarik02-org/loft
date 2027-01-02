import { expect, it } from "vite-plus/test";

import { wordsIn } from "./progressUpdates.ts";
import type { Block } from "./progressUpdates.ts";

const thinking = (words: string): Block => ({ type: "thinking", words });
const text = (words: string): Block => ({ type: "text", words });
const call = (words = "bash"): Block => ({ type: "call", words });

it("takes the last of two blocks of thinking before a call for words of the agent", () => {
  expect(wordsIn([thinking("Hm."), thinking("I look at the log."), call(), call()])).toEqual({
    text: "I look at the log.",
    thinking: "Hm.",
  });
});

it.each([
  ["is alone", [thinking("I look."), call()]],
  ["has only an empty one before it", [thinking(""), thinking("I look."), call()]],
  ["stands before no call", [thinking("Hm."), thinking("I look.")]],
  ["stands before what the agent says itself", [thinking("Hm."), thinking("I look."), call("say")]],
  ["stands before the answer of the agent", [thinking("Hm."), thinking("I look."), call("finish")]],
])("leaves a block a thought that %s", (_, blocks) => {
  expect(wordsIn(blocks).text).toBe("");
});

it("sets it apart from the text of the answer, whose own pieces stay together", () => {
  expect(wordsIn([text("On"), text("e."), thinking("Hm."), thinking("Two."), call()])).toEqual({
    text: "One.\n\nTwo.",
    thinking: "Hm.",
  });
});
