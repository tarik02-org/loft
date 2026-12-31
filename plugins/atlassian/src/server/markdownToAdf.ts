import type { AdfMark, AdfNode } from "./adf.ts";
import { accountIn } from "./mentioned.ts";
import { preparedText, withBox } from "./preparedText.ts";
import type { Block, Inline, Item, Picture } from "./preparedText.ts";

// Jira refuses a whole document for one node that is not where its schema has it.

/** Jira takes one mark of a kind, and beside `code` only a link. */
const textNodes = (value: string, marks: ReadonlyArray<AdfMark>): ReadonlyArray<AdfNode> => {
  const isCode = marks.some(({ type }) => type === "code");
  const kept = marks.filter(
    ({ type }, index) =>
      marks.findIndex((other) => other.type === type) === index && (!isCode || type === "code" || type === "link"),
  );
  // An end of a line is one here too, as in the comments of other hosts and in what the app shows.
  return value
    .split(/(\r?\n)/)
    .flatMap((part, index): ReadonlyArray<AdfNode> =>
      index % 2 === 1
        ? [{ type: "hardBreak" }]
        : part === ""
          ? []
          : [{ type: "text", text: part, ...(kept.length === 0 ? {} : { marks: kept }) }],
    );
};

const wordsOf = (nodes: ReadonlyArray<Inline>): string =>
  nodes
    .map((node) =>
      "value" in node
        ? node.value
        : "children" in node
          ? wordsOf(node.children)
          : node.type === "picture"
            ? node.name
            : " ",
    )
    .join("");

const MARKS = { strong: "strong", emphasis: "em", delete: "strike" } as const;

const line = (nodes: ReadonlyArray<Inline>, marks: ReadonlyArray<AdfMark> = []): ReadonlyArray<AdfNode> =>
  nodes.flatMap((node): ReadonlyArray<AdfNode> => {
    switch (node.type) {
      case "text":
        return textNodes(node.value, marks);
      case "code":
        return textNodes(node.value, [...marks, { type: "code" }]);
      case "strong":
      case "emphasis":
      case "delete":
        return line(node.children, [...marks, { type: MARKS[node.type] }]);
      case "link": {
        const id = accountIn(node.address);
        return id === undefined
          ? line(node.children, [...marks, { type: "link", attrs: { href: node.address } }])
          : [{ type: "mention", attrs: { id, text: wordsOf(node.children) } }];
      }
      case "break":
        return [{ type: "hardBreak" }];
      case "picture":
        // They stand between lines: `lineAndPictures`.
        return [];
    }
  });

const pictureOf = ({ address, name }: Picture): AdfNode => ({
  type: "mediaSingle",
  attrs: { layout: "center" },
  content: [{ type: "media", attrs: { type: "external", url: address, ...(name === "" ? {} : { alt: name }) } }],
});

type Part = Picture | ReadonlyArray<Inline>;
const isPicture = (part: Part): part is Picture => "type" in part;

/** What stands between two pictures of a line, with the marks that are around both. */
const partsOf = (nodes: ReadonlyArray<Inline>): ReadonlyArray<Part> => {
  const parts: Array<Part> = [];
  const add = (node: Inline) => {
    const last = parts.at(-1);
    if (last === undefined || isPicture(last)) {
      parts.push([node]);
    } else {
      parts.splice(-1, 1, [...last, node]);
    }
  };
  for (const node of nodes) {
    if (node.type === "picture") {
      parts.push(node);
    } else if ("children" in node) {
      for (const part of partsOf(node.children)) {
        if (isPicture(part)) {
          parts.push(part);
        } else {
          add({ ...node, children: part });
        }
      }
    } else {
      add(node);
    }
  }
  return parts;
};

const isEmpty = (node: Inline) => node.type === "break" || (node.type === "text" && node.value.trim() === "");
/** Without the ends of lines and the spaces that were beside a picture. */
const trimmed = (nodes: ReadonlyArray<Inline>): ReadonlyArray<Inline> => {
  const start = nodes.findIndex((node) => !isEmpty(node));
  const end = nodes.findLastIndex((node) => !isEmpty(node));
  return nodes.slice(Math.max(start, 0), end + 1).map((node, index, all) => {
    if (node.type !== "text") {
      return node;
    }
    const value = index === 0 ? node.value.trimStart() : node.value;
    return { type: node.type, value: index === all.length - 1 ? value.trimEnd() : value };
  });
};

/** Jira has no picture in a line, but one beneath another: a line with some becomes several. */
const lineAndPictures = (
  nodes: ReadonlyArray<Inline>,
  lineOf: (nodes: ReadonlyArray<Inline>) => AdfNode,
): ReadonlyArray<AdfNode> => {
  const parts = partsOf(nodes);
  return parts.some(isPicture)
    ? parts.flatMap((part) => {
        if (isPicture(part)) {
          return [pictureOf(part)];
        }
        const words = trimmed(part);
        return words.length === 0 ? [] : [lineOf(words)];
      })
    : [lineOf(nodes)];
};

const paragraph = (nodes: ReadonlyArray<Inline>): AdfNode => ({ type: "paragraph", content: line(nodes) });
const paragraphs = (nodes: ReadonlyArray<Inline>) => lineAndPictures(nodes, paragraph);

/** Tasks need an ID that no other has. */
const localId = ({ at }: { readonly at: number }): string => `task-${at}`;

/** Each item a box with a line of text: that is what a list of tasks can hold. */
const tasksOf = (items: ReadonlyArray<Item>): ReadonlyArray<AdfNode> => {
  const tasks = items.flatMap((item): ReadonlyArray<AdfNode> => {
    const { isDone, children } = item;
    const [text, ...others] = children;
    return isDone === undefined ||
      text?.type !== "paragraph" ||
      others.length > 0 ||
      partsOf(text.children).some(isPicture)
      ? []
      : [
          {
            type: "taskItem",
            attrs: { localId: localId(item), state: isDone ? "DONE" : "TODO" },
            content: line(text.children),
          },
        ];
  });
  return tasks.length < items.length ? [] : tasks;
};

/** `isNested` in the item of a list, or in a quote: only text, lists and code may be there. */
const blocks = (nodes: ReadonlyArray<Block>, isNested: boolean): ReadonlyArray<AdfNode> =>
  nodes.flatMap((node): ReadonlyArray<AdfNode> => {
    switch (node.type) {
      case "paragraph":
        return paragraphs(node.children);
      case "heading":
        return isNested
          ? paragraphs(node.children)
          : lineAndPictures(node.children, (words) => ({
              type: "heading",
              attrs: { level: node.level },
              content: line(words),
            }));
      case "code":
        return [
          {
            type: "codeBlock",
            ...(node.language === "" ? {} : { attrs: { language: node.language } }),
            content: node.value === "" ? [] : [{ type: "text", text: node.value }],
          },
        ];
      case "rule":
        return isNested ? [] : [{ type: "rule" }];
      case "quote":
        return isNested ? blocks(node.children, true) : [{ type: "blockquote", content: blocks(node.children, true) }];
      case "list": {
        const { start, items } = node;
        const tasks = isNested || start !== undefined ? [] : tasksOf(items);
        if (tasks.length > 0) {
          return [{ type: "taskList", attrs: { localId: localId(node) }, content: tasks }];
        }
        return [
          {
            type: start === undefined ? "bulletList" : "orderedList",
            ...(start === undefined || start === 1 ? {} : { attrs: { order: start } }),
            content: items.map((item) => {
              const children = withBox(item);
              const content = blocks(children, true);
              // An item has to begin with one.
              return {
                type: "listItem",
                content: [children[0], content[0]].every((first) => first?.type === "paragraph")
                  ? content
                  : [paragraph([]), ...content],
              };
            }),
          },
        ];
      }
      case "table":
        return isNested
          ? node.rows.flat().flatMap(paragraphs)
          : [
              {
                type: "table",
                content: node.rows.map((row, index) => ({
                  type: "tableRow",
                  content: row.map((cell) => ({
                    type: index === 0 ? "tableHeader" : "tableCell",
                    content: paragraphs(cell),
                  })),
                })),
              },
            ];
    }
  });

export type AdfDocument = AdfNode & { readonly version: 1 };

/** Markdown as Jira Cloud takes it. */
export const markdownToAdf = (markdown: string): AdfDocument => ({
  version: 1,
  type: "doc",
  content: blocks(preparedText(markdown), false),
});
