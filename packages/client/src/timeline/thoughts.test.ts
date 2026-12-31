import { expect, it } from "vite-plus/test";

import type * as Thread from "@loft/domain/Thread";
import type { ThreadView } from "@loft/domain/ThreadView";

import { bash, itemAt, resultAt, says, turnOf, userAt } from "#/testing/turns.ts";
import { goesOnNow } from "#/timeline/row.ts";
import { timelineRows } from "#/timeline/makeTimeline.ts";
import { lastLines, makeLastLines, partsOfLine } from "#/timeline/thoughts.ts";
import { lookWith } from "#/testing/looks.ts";

const textsOf = (thought: string) => lastLines(thought).map(({ text }) => text);
/** Bold in brackets. */
const drawn = (line: string) =>
  partsOfLine(line)
    .map(({ text, isBold }) => (isBold ? `[${text}]` : text))
    .join("");

it("has the last lines of a thought, and none that are empty", () => {
  expect(textsOf("")).toEqual([]);
  expect(textsOf("\n\n")).toEqual([]);
  expect(textsOf("One\n\n**")).toEqual(["One"]);
  expect(textsOf("One\n\nTwo\n")).toEqual(["One", "Two"]);
  expect(textsOf("One\nTwo\nThree\n\nFour\nFive")).toEqual(["Two", "Three", "Four", "Five"]);
});

it("has the next thought by itself where those before it have lines of their own", () => {
  const linesOf = makeLastLines(false);
  expect(linesOf("One\nTwo").map(({ text }) => text)).toEqual(["One", "Two"]);
  expect(linesOf("Next").map(({ text }) => text)).toEqual(["Next"]);
});

it("goes on with the next thought under the lines of those before it, so that there are never fewer", () => {
  const linesOf = makeLastLines(true);
  const textsNow = (thought: string) => linesOf(thought).map(({ text }) => text);
  expect(textsNow("One\nTwo\nThree")).toEqual(["One", "Two", "Three"]);
  // Of what is stored there may be only the beginning.
  expect(textsNow("One\nTw")).toEqual(["One", "Two", "Three"]);
  expect(textsNow("Next")).toEqual(["One", "Two", "Three", "Next"]);
  expect(textsNow("Next\nand more")).toEqual(["Two", "Three", "Next", "and more"]);
  const names = linesOf("Next\nand more").map(({ name }) => name);
  expect(new Set(names).size).toBe(4);
  expect(linesOf("Next\nand more here").map(({ name }) => name)).toEqual(names);
});

it("keeps the place of each line while more comes", () => {
  const before = lastLines("One\nTwo");
  expect(lastLines("One\nTwo and more\nThree").map(({ at }) => at)).toEqual([...before.map(({ at }) => at), 17]);
});

it("draws the model's own headings in bold, also before their end is there", () => {
  expect(drawn("**Checking the tides**")).toBe("[Checking the tides]");
  expect(["**Check", "**Checking the tides*"].map(drawn)).toEqual(["[Check]", "[Checking the tides]"]);
  expect(drawn("## Checking the `tides`")).toBe("[Checking the tides]");
  expect(drawn("It is **high** water at `noon`")).toBe("It is [high] water at noon");
  expect(drawn("2 * 3 * 4")).toBe("2 * 3 * 4");
  expect(["**", "`"].map(drawn)).toEqual(["", ""]);
});

const thoughtIn = (
  items: ReadonlyArray<Thread.Item>,
  more: { readonly view?: Partial<ThreadView>; readonly partial?: string } = {},
) => {
  const rows = timelineRows({
    turns: [turnOf([userAt(0), ...items], { state: "running" })],
    live: { partial: more.partial === undefined ? null : { ...says("", [], more.partial), toolCalls: [] }, tools: [] },
    running: true,
    children: [],
    requests: [],
    look: lookWith(more.view ?? {}),
    expanded: new Set(),
  });
  const row = rows.find(goesOnNow);
  return row?.thought?.content._tag === "Thought" ? row.thought.content.text : undefined;
};

it("keeps the last thought with what the agent does by it, until it thinks or says something else", () => {
  const thinks = itemAt(1, says("", [bash("a")], "I look there"));
  expect(thoughtIn([], { partial: "I lo" })).toBe("I lo");
  expect(thoughtIn([thinks])).toBe("I look there");
  expect(thoughtIn([thinks, resultAt(2, "a"), itemAt(3, says("", [bash("b")]))])).toBe("I look there");
  expect(thoughtIn([thinks, resultAt(2, "a", { isError: true })])).toBe("I look there");
  expect(thoughtIn([thinks, resultAt(2, "a")], { partial: "Not there" })).toBe("Not there");
  expect(thoughtIn([thinks, resultAt(2, "a"), itemAt(3, says("It is not there", [bash("b")]))])).toBeUndefined();
  expect(thoughtIn([thinks], { view: { "shows.thinking": false } })).toBeUndefined();
});
