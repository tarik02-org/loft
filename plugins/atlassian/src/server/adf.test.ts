import { expect, it } from "vite-plus/test";

import type { AdfNode } from "./adf.ts";
import { adfToMarkdown } from "./adfToMarkdown.ts";
import { markdownToAdf } from "./markdownToAdf.ts";
import { mentionOf } from "./mentioned.ts";

const text = (value: string, ...marks: ReadonlyArray<string>): AdfNode => ({
  type: "text",
  text: value,
  ...(marks.length === 0 ? {} : { marks: marks.map((type) => ({ type })) }),
});
const paragraph = (...content: ReadonlyArray<AdfNode | string>): AdfNode => ({
  type: "paragraph",
  content: content.map((one) => (typeof one === "string" ? text(one) : one)),
});
/** A document as Jira answers with one. */
const read = (...content: ReadonlyArray<AdfNode>) =>
  adfToMarkdown(JSON.parse(JSON.stringify({ version: 1, type: "doc", content })));

const SAME = [
  "# Crash on launch",
  "Opens **then** *dies* with `EPIPE`, see [the log](https://logs.test/1).",
  "- first\n- second\n  1. nested",
  "```ts\nconst a = 1;\n```",
  "> quoted",
  "- [x] shipped\n- [ ] review",
  "Line one\\\nline two",
  "- first\n\n  second\n\n  2. third",
  "| a | b |\n| - | - |\n| 1 | 2 |",
  "---",
  String.raw`Typed \*stars\*, \_under\_ but snake_case-less, \[box] \<b> & a \ \`tick\``,
  "\\# heading\n\\> quote\n\\- list\n1\\. list".replaceAll("\n", "\\\n"),
  "Run ``a ` b`` or `` `edge` ``.",
  "````md\n```\nnested\n```\n````",
].join("\n\n");

it("writes Markdown as a document of Jira, and reads the same back", () => {
  expect(adfToMarkdown(JSON.parse(JSON.stringify(markdownToAdf(SAME))))).toBe(SAME);
});

it("writes only what Jira's schema has in such a place", () => {
  const { content } = markdownToAdf("- # Title\n  > quoted\n  ***\n  | a |\n  | - |\n  | 1 |\n\n> - [ ] task");
  expect(content).toEqual([
    {
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [paragraph(), paragraph("Title"), paragraph("quoted"), paragraph("a"), paragraph("1")],
        },
      ],
    },
    {
      type: "blockquote",
      content: [{ type: "bulletList", content: [{ type: "listItem", content: [paragraph("[ ] ", "task")] }] }],
    },
  ]);
  // Beside `code`, only a link may be there.
  expect(markdownToAdf("**`x`**").content).toEqual([paragraph(text("x", "code"))]);
});

it("reads an item that begins with code, which is still in the item then", () => {
  const list = "- ```js\n  x\n  ```\n- Title";
  expect(adfToMarkdown(JSON.parse(JSON.stringify(markdownToAdf(list))))).toBe(list);
});

it("keeps the ends of lines that somebody has written", () => {
  expect(markdownToAdf("one\ntwo").content).toEqual([paragraph("one", { type: "hardBreak" }, "two")]);
});

it("follows links that are written with a name, and keeps footnotes", () => {
  const written = JSON.stringify(
    markdownToAdf("See [the docs][d] and more[^1].\n\n[d]: https://docs.test\n[^1]: A note"),
  );
  expect(written).toContain('"href":"https://docs.test"');
  expect(written).toContain("A note");
});

it("reads what Markdown has nothing for as its text", () => {
  expect(
    read(
      paragraph(
        { type: "mention", attrs: { id: "1", text: "@Ann Lee" } },
        " moved ",
        { type: "inlineCard", attrs: { url: "https://acme.atlassian.net/browse/ENG-1" } },
        " to ",
        { type: "status", attrs: { text: "In Progress", color: "blue" } },
        " on ",
        { type: "date", attrs: { timestamp: "1767225600000" } },
        " ",
        { type: "emoji", attrs: { shortName: ":tada:", text: "🎉" } },
        text(" today", "underline"),
      ),
      { type: "panel", attrs: { panelType: "info" }, content: [paragraph("Beware")] },
      { type: "expand", attrs: { title: "Details" }, content: [paragraph("inside")] },
      {
        type: "mediaSingle",
        content: [
          { type: "media", attrs: { id: "m", type: "file", alt: "screen.png" } },
          { type: "caption", content: [text("What I saw")] },
        ],
      },
    ),
  ).toBe(
    [
      "@Ann Lee moved https://acme.atlassian.net/browse/ENG-1 to In Progress on 2026-01-01 🎉 today",
      "> Beware",
      "**Details**\n\ninside",
      "*(attachment screen.png, not shown here)*\n\nWhat I saw",
    ].join("\n\n"),
  );
});

it("reads marks that Jira has split where something else begins", () => {
  const link = { type: "link", attrs: { href: "https://a.test" } };
  expect(read(paragraph(text("Note", "strong"), text(":", "strong", "underline"), " text"))).toBe("**Note:** text");
  expect(read(paragraph(text("a ", "strong"), text("b", "strong", "em"), text(" c", "strong")))).toBe("**a *b* c**");
  expect(
    read(
      paragraph(
        { type: "text", text: "the ", marks: [link] },
        { type: "text", text: "log", marks: [link, { type: "strong" }] },
        ".",
      ),
    ),
  ).toBe("[the **log**](https://a.test).");
  expect(read(paragraph(text("a", "code"), text("b", "code", "underline")))).toBe("`ab`");
});

it("never loses the text of nodes that it does not know", () => {
  expect(
    read(
      { type: "futureBlock", content: [{ type: "futureRow", content: [paragraph("deep "), paragraph("down")] }] },
      { type: "futureCard", attrs: { title: "A title" } },
      { type: "futureLine", text: "a line" },
      {
        type: "futureLines",
        content: [text("one "), { type: "futureInline", attrs: { text: "two" } }, text(" three")],
      },
      paragraph("said by ", { type: "futureInline", content: [text("somebody", "futureMark")] }),
      {
        type: "taskList",
        content: [
          { type: "taskItem", attrs: { state: "TODO" }, content: [text("outer")] },
          { type: "taskList", content: [{ type: "taskItem", attrs: { state: "DONE" }, content: [text("inner")] }] },
        ],
      },
    ),
  ).toBe(
    ["deep\n\ndown", "A title", "a line", "one two three", "said by somebody", "- [ ] outer\n  - [x] inner"].join(
      "\n\n",
    ),
  );
  // Not even a document as nobody expects it.
  expect(adfToMarkdown({ type: "doc", content: [{ type: 7, content: [{ text: "odd" }] }] })).toBe("odd");
  expect(adfToMarkdown(null)).toBe("");
});

const cell = (...content: ReadonlyArray<AdfNode>): AdfNode => ({ type: "tableCell", content });

it("keeps the cells of a table in their rows, whatever is in them", () => {
  expect(
    read({
      type: "table",
      content: [
        { type: "tableRow", content: [{ type: "tableHeader", attrs: { colspan: 2 }, content: [paragraph("Both")] }] },
        {
          type: "tableRow",
          content: [cell(paragraph("a|b"), paragraph("c")), cell(paragraph("d", { type: "hardBreak" }, "e"))],
        },
      ],
    }),
  ).toBe("| Both | |\n| - | - |\n| a\\|b c | d e |");
});

it("names somebody by their account, so that they hear of it", () => {
  const said = `Ask ${mentionOf({ id: "557058:5b10-aa" }, "Ann_Lee [QA]")}, please`;
  expect(markdownToAdf(said).content).toEqual([
    paragraph("Ask ", { type: "mention", attrs: { id: "557058:5b10-aa", text: "@Ann_Lee [QA]" } }, ", please"),
  ]);
});
