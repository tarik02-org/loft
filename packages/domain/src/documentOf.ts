import { mentionsIn, piecesOf, renderMention, replaceMentions } from "./Mention.ts";
import type { Mention } from "./Mention.ts";
import { toMarkdown } from "./toMarkdown.ts";
import { mentionContent } from "./writtenNode.ts";
import type { WrittenNode } from "./writtenNode.ts";

/** A mention, or what is bold or code: what somebody types most, and what is hard to read by its signs. */
const MARKED =
  /(?<mention>\[[@/$](?:\\.|[^\]\\])*\]\(loft:[^)\s]+\))|\*\*(?<bold>[^\s*](?:[^*]*[^\s*])?)\*\*|`(?<code>[^\s`](?:[^`]*[^\s`])?)`/g;

function inline(line: string): Array<WrittenNode> {
  const parts: Array<WrittenNode> = [];
  let end = 0;
  const add = (text: string, ...marks: ReadonlyArray<string>) => {
    if (text !== "") {
      parts.push({ type: "text", text, ...(marks.length === 0 ? {} : { marks: marks.map((type) => ({ type })) }) });
    }
  };
  for (const { 0: whole, index, groups = {} } of line.matchAll(MARKED)) {
    const { mention = "", bold, code } = groups;
    const [spoken] = mentionsIn(mention);
    add(line.slice(end, index));
    if (spoken !== undefined) {
      parts.push(mentionContent(spoken));
    } else if (bold !== undefined) {
      add(bold, "bold");
    } else if (code !== undefined) {
      add(code, "code");
    } else {
      add(whole);
    }
    end = index + whole.length;
  }
  add(line.slice(end));
  return parts;
}

const paragraph = (line: string): WrittenNode => ({ type: "paragraph", content: inline(line) });

/** Of a text where no sign but those of mentions means anything. Which of them count can be said. */
export const linesOf = (text: string, isMention: (mention: Mention) => boolean = () => true): Array<WrittenNode> =>
  text.split("\n").map((line) => ({
    type: "paragraph",
    content: piecesOf(line).map(({ text: piece, mention }) =>
      mention !== undefined && isMention(mention) ? mentionContent(mention) : { type: "text", text: piece },
    ),
  }));

/** Lines, with quotes and code as blocks. Lists and headings stay as they were typed. */
function blocksOf(lines: ReadonlyArray<string>): Array<WrittenNode> {
  const blocks: Array<WrittenNode> = [];
  /** Blocks are an empty line apart by themselves, so that one is no line of the text. */
  const addBlock = (block: WrittenNode) => {
    const before = blocks.at(-1);
    if (before?.type === "paragraph" && before.content?.length === 0) {
      blocks.pop();
    }
    blocks.push(block);
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const fence = /^(?<ticks>`{3,})(?<language>[\w+-]*)$/.exec(line)?.groups;
    const end = fence === undefined ? -1 : lines.indexOf(fence["ticks"] ?? "", index + 1);
    if (fence !== undefined && end !== -1) {
      const code = lines.slice(index + 1, end).join("\n");
      addBlock({
        type: "codeBlock",
        attrs: { language: fence["language"] ?? "" },
        content: code === "" ? [] : [{ type: "text", text: code }],
      });
      index = end;
    } else if (/^>(?: |$)/.test(line)) {
      const past = lines.findIndex((other, at) => at > index && !/^>(?: |$)/.test(other));
      const quoted = lines.slice(index, past === -1 ? lines.length : past);
      addBlock({ type: "blockquote", content: blocksOf(quoted.map((one) => one.slice(2))) });
      index += quoted.length - 1;
    } else {
      const before = blocks.at(-1);
      const isGap = line === "" && before !== undefined && before.type !== "paragraph";
      if (!isGap || lines[index - 1] === "") {
        blocks.push(paragraph(line));
      }
    }
  }
  return blocks;
}

/**
 * What was sent, for the message field again. It is sent as it was unless somebody changes it: where the blocks would
 * come out as another text, there are only lines.
 */
export function documentOf(text: string): WrittenNode {
  const lines = text.split("\n");
  const formatted: WrittenNode = { type: "doc", content: blocksOf(lines) };
  // Skills had another sign once.
  return toMarkdown(formatted) === replaceMentions(text.trim(), renderMention)
    ? formatted
    : {
        type: "doc",
        content: linesOf(text, () => false),
      };
}
