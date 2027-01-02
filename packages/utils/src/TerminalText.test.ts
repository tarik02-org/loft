import { expect, it } from "vite-plus/test";

import * as TerminalText from "./TerminalText.ts";

const read = (...chunks: ReadonlyArray<string | Uint8Array>) => {
  const plain = TerminalText.make();
  const encoder = new TextEncoder();
  const text = chunks.map((chunk) => plain.push(typeof chunk === "string" ? encoder.encode(chunk) : chunk)).join("");
  return text + plain.end();
};

it("removes colors, titles and hyperlinks", () => {
  expect(read("\u001B[1;32mok\u001B[0m \u001B]0;title\u0007done\r\n")).toBe("ok done\n");
  expect(read("\u001B]8;;https://example.com\u001B\\link\u001B]8;;\u001B\\")).toBe("link");
});

it("keeps only where a progress bar ended", () => {
  expect(read("10%\r50%\r100%\r\nnext\r\n")).toBe("100%\nnext\n");
});

it("joins sequences and letters that arrive in pieces", () => {
  const letter = new TextEncoder().encode("ї");
  expect(read("\u001B[3", "1mred\u001B[0m ", letter.slice(0, 1), letter.slice(1), "\r\n")).toBe("red ї\n");
});

it("knows what stands on a line that has no end yet, and gives it only once", () => {
  const plain = TerminalText.make();
  const push = (text: string) => plain.push(new TextEncoder().encode(text));
  expect([push("Cloning\r\n10%\r\u001B[1mUser"), plain.unfinished()]).toEqual(["Cloning\n", "User"]);
  push("name: ");
  expect([plain.unfinished(), plain.unfinished()]).toEqual(["Username: ", "Username: "]);
  expect([push("mira\r\n"), plain.unfinished(), plain.end()]).toEqual(["Username: mira\n", "", ""]);
});

it("shows the end of a long text and says so", () => {
  const long = Array.from({ length: 5000 }, (_, index) => `line ${index}`).join("\n");
  const [, shown, all, end = ""] =
    /^\[Only the end is shown: (\d+) of (\d+) characters\. Ask\]\n([^]*)$/.exec(TerminalText.tail(long, "Ask")) ?? [];
  expect([Number(shown), Number(all)]).toEqual([end.length, long.length]);
  expect(TerminalText.tail(long).endsWith("line 4999")).toBe(true);
  expect(TerminalText.tail("short")).toBe("short");
  // Its beginning is gone already.
  expect(TerminalText.tail("short", "", { of: 9 })).toBe("[Only the end is shown: 5 of 9 characters]\nshort");
});

it("keeps the end of what comes in parts, and how long all of it was", () => {
  const kept = TerminalText.keepEnd(5);
  kept.push("one ");
  kept.push("two three");
  expect(kept.read()).toEqual({ text: "three", length: 13 });
});

it("keeps SGR offsets beside settled text, never titles or overwritten progress", () => {
  const plain = TerminalText.make();
  const push = (text: string) => plain.push(new TextEncoder().encode(text));
  expect(push("10%\r\u001b]0;title\u0007\u001b[3")).toBe("");
  expect(push("1mFAIL\r\nnext")).toBe("FAIL\n");
  expect(plain.unfinished()).toBe("next");
  expect(plain.colors()).toEqual({ sgr: [[0, "31"]] });
  expect(push("\u001b[0m done")).toBe("");
  expect(plain.end()).toBe("next done");
  expect(plain.colors()).toEqual({
    sgr: [
      [0, "31"],
      [9, "0"],
    ],
  });
});

it("shows the colors of an unfinished line without counting it twice", () => {
  const plain = TerminalText.make();
  plain.push(new TextEncoder().encode("done\n\u0007\u001b[32mwaiting"));
  expect(plain.colors(5)).toEqual({ sgr: [[0, "32"]] });
  expect(plain.end()).toBe("waiting");
  expect(plain.colors(5)).toEqual({ sgr: [[0, "32"]] });
});

it("strips escapes from pipes without changing record separators", () => {
  const plain = TerminalText.make(undefined, "pipe");
  expect(plain.push(new TextEncoder().encode("a\0\u001b[31mb\rnext\u001b[m\n"))).toBe("a\0b\rnext\n");
});
