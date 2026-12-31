import type * as Schema from "effect/Schema";

import { readAdf } from "./adf.ts";
import type { AdfNode } from "./adf.ts";
import { nodeToMarkdown } from "./adfToMarkdown.ts";
import { parseMarkdown, writeMarkdown } from "./markdown.ts";
import { markdownToAdf } from "./markdownToAdf.ts";
import type { AdfDocument } from "./markdownToAdf.ts";

/** Stands between two lists, which would be one without it. */
const isBetween = (text: string) => /^<!--.*-->$/s.test(text);

/** The blocks of a text, each written in one way. */
const blocksOf = (markdown: string): ReadonlyArray<string> =>
  parseMarkdown(markdown)
    .children.map((node) => writeMarkdown([node]))
    .filter((text) => !isBetween(text));

interface Known {
  readonly node: AdfNode;
  /** How it reads. */
  readonly blocks: ReadonlyArray<string>;
}

/**
 * A document with another text, given as Markdown. What reads as before stays as it was, block by block: Markdown has
 * nothing for macros, pictures, colors and columns, and a change of one line would take all of these away.
 */
export function changedAdf(before: Schema.Json, markdown: string): AdfDocument {
  const wanted = blocksOf(markdown);
  // An address by name may be said anywhere in the text.
  const names = wanted.filter((text) => /^\[[^\]]+\]: /.test(text));
  const known: Array<Known> = (readAdf(before)?.content ?? []).map((node) => ({
    node,
    blocks: blocksOf(nodeToMarkdown(node)),
  }));
  const content: Array<AdfNode> = [];
  let fresh: Array<string> = [];
  const flush = () => {
    if (fresh.length > 0) {
      content.push(...(markdownToAdf([...fresh, ...names].join("\n\n")).content ?? []));
      fresh = [];
    }
  };
  for (let at = 0; at < wanted.length;) {
    const found = known.findIndex(
      ({ blocks }) => blocks.length > 0 && blocks.every((text, index) => text === wanted[at + index]),
    );
    const [kept] = found === -1 ? [] : known.splice(found, 1);
    if (kept === undefined) {
      fresh.push(wanted[at] ?? "");
      at += 1;
    } else {
      flush();
      content.push(kept.node);
      at += kept.blocks.length;
    }
  }
  flush();
  return { type: "doc", version: 1, content };
}
