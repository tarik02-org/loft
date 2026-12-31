import * as Excerpt from "@loft/utils/Excerpt";
import * as Schema from "effect/Schema";

import { Attachment } from "./Attachment.ts";
import { Capture } from "./Capture.ts";
import { evidentSecret } from "./evidentSecret.ts";

/** Whose words they are. `automation` sent a message, and `plugin` is all that came from outside. */
export const Author = Schema.Literals(["person", "agent", "tool", "plugin", "automation"]);
export type Author = typeof Author.Type;
/** Whose they are, as the person reads it. */
export const AUTHORS: Readonly<Record<Author, string>> = {
  person: "You",
  agent: "The agent",
  tool: "A call",
  plugin: "From outside",
  automation: "An automation",
};
/** The same as agents are told. */
export const SAID_BY: Readonly<Record<Author, string>> = {
  person: "by the person",
  agent: "by the agent",
  tool: "in a call",
  plugin: "from outside",
  automation: "by an automation",
};

/**
 * A place where words were on their way, by its kind: threads are the first of them. At the first step somebody said the
 * words, and at each one after it somebody handed them on.
 */
export const Step = Schema.Union([
  Schema.TaggedStruct("Thread", {
    /** The place, as `fragmentId` writes it. */
    id: Schema.String,
    /** What the thread was called then. */
    title: Schema.String,
    who: Author,
    /** When they came there, in milliseconds since the epoch. */
    at: Schema.Finite,
    /** What was said of the words there, by who handed them on. */
    comment: Schema.optionalKey(Schema.String),
  }),
]);
export type Step = typeof Step.Type;

const SpokenOf = Schema.Struct({
  kind: Schema.Literals(["attachment", "capture"]),
  id: Schema.String,
  /** Where its name is in the words. */
  start: Schema.Int,
  end: Schema.Int,
});
export type SpokenOf = typeof SpokenOf.Type;

/**
 * What a message quotes, as it stood when it was sent: the thread that it is from may be gone later. In the text it is
 * a mention of the place, with what the person says of it.
 */
export const Citation = Schema.Struct({
  /** The place, as `fragmentId` writes it. */
  id: Schema.String,
  /** All of them; none if there is a secret in them. */
  words: Schema.String,
  who: Author,
  /** When they were said, in milliseconds since the epoch. */
  at: Schema.Finite,
  /** The title of the thread they are from, if that is another one. */
  thread: Schema.NullOr(Schema.String),
  /** All places that they were at, from where they were said to the one with this `id`; left out if that is the only one. */
  way: Schema.optionalKey(Schema.Array(Step)),
  /** The files that they speak of and that came along with them, and the captures, in their order. */
  spokenOf: Schema.optionalKey(Schema.Array(SpokenOf)),
  /** What came with the message, if all of it is quoted. */
  files: Schema.optionalKey(Schema.Array(Attachment)),
});
export type Citation = typeof Citation.Type;

/** What goes along with something that an agent writes: what was said elsewhere, and files. */
export const Along = Schema.Struct({
  citations: Schema.optionalKey(Schema.Array(Citation)),
  captures: Schema.optionalKey(Schema.Array(Capture)),
  /** All of them, also those of the citations and captures. */
  attachments: Schema.optionalKey(Schema.Array(Attachment)),
});
export type Along = typeof Along.Type;

/** Those that are not drawn with what they belong to. */
export function looseFiles({ citations = [], captures = [], attachments = [] }: Along): ReadonlyArray<Attachment> {
  const held = new Set([
    ...citations.flatMap(({ files = [] }) => files.map(({ id }) => id)),
    ...captures.flatMap(({ attachmentIds }) => attachmentIds),
  ]);
  return attachments.filter(({ id }) => !held.has(id));
}

const LONGEST_LABEL = 80;

/** What the text of a message has of words that it quotes: how they begin, unless a secret is among them. */
export const labelOf = (words: string): string =>
  (evidentSecret(words) === undefined ? Excerpt.start(Excerpt.line(words), LONGEST_LABEL) : "") || "Message";
