import { expect, it } from "vite-plus/test";

import { isKey, sentBy, typedWords } from "./TypedStep.ts";

const sent = (key: string, isApplication = false) => sentBy(key, { isApplication });

it("sends what a keyboard would, and arrows in the way that a program has asked for", () => {
  expect(["Enter", "Tab", "Escape", "Ctrl+C", "Ctrl+d", "Backspace"].map((key) => sent(key))).toEqual([
    "\r",
    "\t",
    "\u001B",
    "\u0003",
    "\u0004",
    "\u007F",
  ]);
  expect([sent("ArrowDown"), sent("ArrowDown", true)]).toEqual(["\u001B[B", "\u001BOB"]);
  expect(["Return", "Ctrl+", "Ctrl+1", "constructor", "enter"].filter(isKey)).toEqual([]);
});

it("says in a line what was typed, in its order", () => {
  expect(typedWords([{ text: "y", key: "Enter" }])).toBe("“y” ⏎");
  expect(typedWords([{ key: "ArrowDown" }, { key: "ArrowDown" }, { key: "Enter" }, { key: "Ctrl+C" }])).toBe(
    "↓ ↓ ⏎ Ctrl+C",
  );
  expect(typedWords([{ text: "" }, { text: ":wq", key: "Enter" }])).toBe("“:wq” ⏎");
});
