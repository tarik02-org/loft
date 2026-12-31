import { expect, it } from "vite-plus/test";

import { chainOf, wordOf } from "./Permission.ts";
import { asSaid, saidWhereSetUp, wordsAfter } from "./ToolWords.ts";
import type { SayOfTools, ToolWords } from "./ToolWords.ts";

const nothing: ToolWords = { set: "tracker", categories: {}, tools: {} };
const after = (...said: ReadonlyArray<SayOfTools["of"]>): ToolWords => ({
  ...said.reduce<Omit<ToolWords, "set">>((before, of) => wordsAfter(before, { set: "tracker", of }), nothing),
  set: "tracker",
});
const close = { tool: "tracker/close", category: "write" } as const;
const wordFor = (all: ReadonlyArray<ToolWords>, { tool, category }: Parameters<typeof asSaid>[1]) =>
  wordOf(chainOf({ kind: "tool.call", target: tool }, asSaid(all, { tool, category })), [saidWhereSetUp(all, { tool })])
    ?.word;

it("says for a tool what is said of it, and else what is said of its category", () => {
  const writes = after({ _tag: "Category", category: "write", word: "ask" });
  expect(wordFor([writes], close)).toBe("ask");
  expect(wordFor([writes], { tool: "tracker/find", category: "read" })).toBeUndefined();
  // Another server may have a tool of the same name.
  expect(wordFor([writes], { tool: "desk/close", category: "write" })).toBeUndefined();
  const own = after(
    { _tag: "Category", category: "write", word: "ask" },
    { _tag: "Tool", tool: "close", word: "allow" },
  );
  expect(wordFor([own], close)).toBe("allow");
  expect(wordFor([own], { tool: "tracker/open", category: "write" })).toBe("ask");
});

it("takes a tool for what the person says that it is", () => {
  const moved = after(
    { _tag: "Category", category: "dangerous", word: "always" },
    { _tag: "Tool", tool: "close", category: "dangerous" },
  );
  expect(wordFor([moved], close)).toBe("always");
  expect(asSaid([moved], { tool: "tracker/open", category: "write" }).category).toBe("write");
});

it("leaves what nobody speaks of, and nothing of what was taken back", () => {
  const both = after(
    { _tag: "Tool", tool: "close", category: "read" },
    { _tag: "Tool", tool: "close", word: "never" },
    { _tag: "Category", category: "read", word: "ask" },
  );
  expect(both).toEqual({
    set: "tracker",
    categories: { read: "ask" },
    tools: { close: { category: "read", word: "never" } },
  });
  const back = [
    { _tag: "Tool", tool: "close", word: null },
    { _tag: "Tool", tool: "close", category: null },
    { _tag: "Category", category: "read", word: null },
  ] as const;
  expect({
    ...back.reduce<Omit<ToolWords, "set">>((all, of) => wordsAfter(all, { set: "tracker", of }), both),
  }).toEqual(nothing);
});
