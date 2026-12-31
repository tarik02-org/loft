import { renderMention } from "./Mention.ts";
import { labelIn, mentionIn } from "./writtenNode.ts";
import type { ReadNode } from "./writtenNode.ts";

/** A fence longer than any in the code. */
const fenceFor = (code: string) =>
  "`".repeat(Math.max(3, ...[...code.matchAll(/`{3,}/g)].map(([ticks]) => ticks.length + 1)));

const MARKS: Readonly<Record<string, string>> = { bold: "**", italic: "*", strike: "~~", code: "`" };

function inline({ type = "text", text = "", marks = [], attrs = {} }: ReadNode): string {
  switch (type) {
    case "hardBreak":
      return "\n";
    case "mention": {
      const mention = mentionIn(attrs);
      return mention === undefined ? labelIn(attrs) : renderMention(mention);
    }
    default: {
      // Marks stick to words: `** bold**` is no bold.
      const [, before = "", words = "", after = ""] = /^(\s*)(.*?)(\s*)$/s.exec(text) ?? [];
      if (words === "") {
        return text;
      }
      const link = marks.find((mark) => mark.type === "link")?.attrs?.["href"];
      const signs = marks.flatMap((mark) => MARKS[mark.type] ?? []);
      const marked = `${signs.join("")}${words}${signs.toReversed().join("")}`;
      return `${before}${typeof link === "string" && link !== words ? `[${marked}](${link})` : marked}${after}`;
    }
  }
}

const indented = (text: string, first: string) =>
  text
    .split("\n")
    .map((line, index) => (index === 0 ? `${first}${line}` : line === "" ? "" : `${" ".repeat(first.length)}${line}`))
    .join("\n");

function block({ type = "paragraph", attrs = {}, content = [] }: ReadNode): string {
  switch (type) {
    case "heading":
      return `${"#".repeat(Number(attrs["level"] ?? 1))} ${content.map(inline).join("")}`;
    case "codeBlock": {
      const code = content.map(({ text = "" }) => text).join("");
      const fence = fenceFor(code);
      return `${fence}${typeof attrs["language"] === "string" ? attrs["language"] : ""}\n${code}\n${fence}`;
    }
    case "blockquote":
      return blocks(content)
        .split("\n")
        .map((line) => (line === "" ? ">" : `> ${line}`))
        .join("\n");
    case "bulletList":
      return content.map((item) => indented(itemOf(item), "- ")).join("\n");
    case "orderedList":
      return content
        .map((item, index) => indented(itemOf(item), `${Number(attrs["start"] ?? 1) + index}. `))
        .join("\n");
    case "horizontalRule":
      return "---";
    default:
      return content.map(inline).join("");
  }
}

/** A list in an item follows its text at once. */
const itemOf = ({ content = [] }: ReadNode): string =>
  content.reduce(
    (text, child, index) =>
      index === 0 ? block(child) : `${text}${child.type?.endsWith("List") === true ? "\n" : "\n\n"}${block(child)}`,
    "",
  );

const isLine = ({ type }: ReadNode) => type === "paragraph";

/** Paragraphs are lines, an empty one between them included; other blocks stand apart. */
const blocks = (content: ReadonlyArray<ReadNode>): string =>
  content.reduce((text, child, index) => {
    const before = content[index - 1];
    const apart = before === undefined ? "" : isLine(before) && isLine(child) ? "\n" : "\n\n";
    return `${text}${apart}${block(child)}`;
  }, "");

/** What was written, as Markdown. Characters stay as they were typed: agents read them, and commands have them. */
export const toMarkdown = (document: ReadNode): string => blocks(document.content ?? []).trim();
