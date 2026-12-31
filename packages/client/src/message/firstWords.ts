import { isList, isObject } from "@loft/domain/itemParts";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Schema from "effect/Schema";

import { MessageDraft } from "#/message/drafts.ts";

/** What is written in a part of a document. Something that is mentioned has its label. */
const textIn = (node: Schema.Json): string => {
  if (!isObject(node)) {
    return "";
  }
  const { type, text, attrs, content } = node;
  if (typeof text === "string") {
    return text;
  }
  if (type === "hardBreak") {
    return "\n";
  }
  const label = attrs !== undefined && isObject(attrs) ? attrs["label"] : undefined;
  return content !== undefined && isList(content)
    ? content.map(textIn).join("")
    : typeof label === "string"
      ? label
      : "";
};
/** Its blocks as lines, without what they look like. */
export const linesOf = (document: MessageDraft["document"]): ReadonlyArray<string> => {
  const content = document?.["content"];
  return content !== undefined && isList(content) ? content.flatMap((block) => textIn(block).split("\n")) : [];
};

const LONGEST = 200;
const isMessage = Schema.is(MessageDraft);

/** What a message that is not sent yet is known by: how it begins, or the first thing that is with it. */
export function firstWords(message: unknown): string {
  if (!isMessage(message)) {
    return "";
  }
  const {
    document,
    files,
    coming = [],
    captures = [],
    citations = [],
    lineComments = [],
    folders = [],
    secrets = [],
  } = message;
  const line = linesOf(document)
    .map(Excerpt.line)
    .find((one) => one !== "");
  const [secret] = secrets;
  const others = [
    ...files.map(({ name }) => name),
    ...coming.map(({ name }) => name),
    ...captures.map(({ title }) => title),
    ...citations.map(({ label }) => label),
    ...lineComments.map(({ comment, path }) => (comment.trim() === "" ? path : comment)),
    ...folders.map(({ path }) => path),
    ...(secret === undefined ? [] : [secret._tag === "New" ? secret.name : secret.ref]),
  ];
  return Excerpt.start(line ?? Excerpt.line(others[0] ?? ""), LONGEST);
}
