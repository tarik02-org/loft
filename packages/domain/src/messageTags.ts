import * as Excerpt from "@loft/utils/Excerpt";

import { showHidden } from "./hiddenText.ts";
import { attributesIn } from "./writtenTags.ts";

// What Loft puts into a text for a model beside the words of who wrote it: each has a tag of its own around it. The
// server renders with these, and what reads such a text as a model does, such as the demo, finds them again. No tag is
// written by hand anywhere else: `docs/internals/context.md`.

/** Around what is Loft's own, or JSON in which nothing can end the tag. */
export const PLAIN = [
  "attachments",
  "automation",
  "context",
  "credentials",
  "equipment",
  "events",
  "folders",
  "harness",
  "news",
  "note",
  "record",
  "restart",
  "skills",
  "tickets",
  "written",
] as const;
/** Around what others wrote, with a `boundary` behind it that they cannot know. */
export const BOUNDED = [
  "before",
  "captures",
  "comments",
  "from-agent",
  "from-outside",
  "outcome",
  "project",
  "quotations",
  "subagent",
  "thread",
] as const;
/** Around each of several within one of those, with the same `boundary`. */
export const INNER = ["capture", "file", "lines", "quotation"] as const;
/** Those that an agent writes, once it was told of them. They mean nothing in what others wrote. */
export const WRITTEN = ["reply", "forward", "react", "mention"] as const;
/** One of a plugin has the plugin's ID before it, so that no two have the same: `handover.brief`. */
export type PluginTag = `${string}.${string}`;
export type PlainTag = (typeof PLAIN)[number] | PluginTag;
export type BoundedTag = (typeof BOUNDED)[number] | (typeof INNER)[number] | PluginTag;

/** Short facts about what is in a tag. What is long, or many, goes into it as JSON. */
export type Attributes = Readonly<Record<string, string>>;

const SIGNS: Readonly<Record<string, string>> = { "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" };
/** On one line, and with nothing in it that could end the value or the tag, or that nobody sees. */
const valueOf = (value: string): string =>
  showHidden(Excerpt.line(value)).replaceAll(/[&"<>]/g, (sign) => SIGNS[sign] ?? sign);
const around = (name: string, text: string, attributes: Attributes): string => {
  const facts = Object.entries(attributes).map(([key, value]) => ` ${key}="${valueOf(value)}"`);
  return `<${name}${facts.join("")}>${text}</${name}>`;
};
const written = (name: string, lines: ReadonlyArray<string>, attributes: Attributes): string =>
  around(name, ["", ...lines, ""].join("\n"), attributes);

export const tagged = (tag: PlainTag, lines: ReadonlyArray<string>, attributes: Attributes = {}): string =>
  written(tag, lines, attributes);
export const bounded = (
  tag: BoundedTag,
  boundary: string,
  lines: ReadonlyArray<string>,
  attributes: Attributes = {},
): string => written(`${tag}-${boundary}`, lines, attributes);

/** As an agent writes it: for it to see how, and for what stands in for one. */
export const asAgentWrites = (tag: (typeof WRITTEN)[number], text: string, attributes: Attributes): string =>
  around(tag, text, attributes);

export interface Block {
  readonly tag: string;
  readonly attributes: ReadonlyMap<string, string>;
  /** With its tags. */
  readonly whole: string;
  readonly inside: string;
}

const OF_PLUGIN = String.raw`[a-z][a-z0-9-]*\.[a-z]+`;
const BLOCK = new RegExp(
  String.raw`(?:^|\n\n)(?<whole><(?<name>(?<plain>${PLAIN.join("|")}|${OF_PLUGIN})|(?<bounded>${BOUNDED.join("|")}|${OF_PLUGIN})-[\w-]+)(?<facts> [^\n>]*)?>\n(?<inside>.*?)\n</\k<name>>)(?=$|\n\n)`,
  "gs",
);

/** Takes a message apart as it is rendered. The words are of who wrote it, and none if nobody did. */
export function takeApart(text: string): { readonly words: string; readonly blocks: ReadonlyArray<Block> } {
  const blocks = [...text.matchAll(BLOCK)].map(({ groups = {} }) => ({
    tag: groups["plain"] ?? groups["bounded"] ?? "",
    attributes: attributesIn(groups["facts"] ?? ""),
    whole: groups["whole"] ?? "",
    inside: groups["inside"] ?? "",
  }));
  return { words: text.replaceAll(BLOCK, "").replace(/^\n\n/, ""), blocks };
}
