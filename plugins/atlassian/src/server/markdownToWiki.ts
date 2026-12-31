import { userIn } from "./mentioned.ts";
import { preparedText, withBox } from "./preparedText.ts";
import type { Block, Inline, Item } from "./preparedText.ts";

const escaped = (text: string): string =>
  text.replaceAll(/[{}[\]*|!]|(?<![\p{L}\p{N}])[_+^~-](?=\S)|(?<=\S)[_+^~-](?![\p{L}\p{N}])/gu, String.raw`\$&`);

/** The braces let it begin and end within a word. It ends with its line, whatever is around it. */
const marked = (sign: string, text: string): string =>
  text
    .split("\n")
    .map((line) => (line === "" ? "" : `{${sign}}${line}{${sign}}`))
    .join("\n");

const link = (text: string, address: string): string =>
  text === "" || text === escaped(address) ? `[${address}]` : `[${text.replaceAll("\n", " ")}|${address}]`;

const inlines = (nodes: ReadonlyArray<Inline>): string =>
  nodes
    .map((node) => {
      switch (node.type) {
        case "text":
          return escaped(node.value);
        case "code":
          return `{{${node.value.replaceAll(/[{}]/g, String.raw`\$&`)}}}`;
        case "strong":
          return marked("*", inlines(node.children));
        case "emphasis":
          return marked("_", inlines(node.children));
        case "delete":
          return marked("-", inlines(node.children));
        case "link": {
          const user = userIn(node.address);
          return user === undefined ? link(inlines(node.children), node.address) : `[~${user}]`;
        }
        case "picture":
          return `!${node.address}!`;
        case "break":
          return "\n";
      }
    })
    .join("");

const itemsOf = (items: ReadonlyArray<Item>, marks: string): string =>
  items
    .map((item) => {
      const children = withBox(item);
      return [
        // An empty line would end the list.
        `${marks} ${children
          .filter(({ type }) => type !== "list")
          .map((child) => block(child))
          .join("\n")}`,
        ...children.filter(({ type }) => type === "list").map((child) => block(child, marks)),
      ].join("\n");
    })
    .join("\n");

/** `marks` are those of the lists that it is in. */
const block = (node: Block, marks = ""): string => {
  switch (node.type) {
    case "paragraph":
      // Lines that would begin something else.
      return inlines(node.children).replaceAll(/^(h[1-6]\.|bq\.|#|-)/gm, String.raw`\$1`);
    case "heading":
      return `h${node.level}. ${inlines(node.children)}`;
    case "code":
      return `{code${node.language === "" ? "" : `:${node.language}`}}\n${node.value}\n{code}`;
    case "rule":
      return "----";
    case "quote":
      return `{quote}\n${blocks(node.children)}\n{quote}`;
    case "list":
      return itemsOf(node.items, `${marks}${node.start === undefined ? "*" : "#"}`);
    case "table":
      return node.rows
        .map((row, index) => {
          const sign = index === 0 ? "||" : "|";
          // Nothing between two of them would be a head.
          return `${sign}${row.map((cell) => inlines(cell) || " ").join(sign)}${sign}`;
        })
        .join("\n");
  }
};

const blocks = (nodes: ReadonlyArray<Block>): string =>
  nodes
    .map((node) => block(node))
    .filter((text) => text !== "")
    .join("\n\n");

/** Markdown as Jira Data Center takes it. */
export const markdownToWiki = (markdown: string): string => blocks(preparedText(markdown));
