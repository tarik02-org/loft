import * as Schema from "effect/Schema";

import { Speaker } from "./Speaker.ts";
import type { Writer } from "./Speaker.ts";

/** Who can write to an agent, as `writerOf` says it. */
const WRITERS = ["person", "otherAgent", "automation", "outside", "plugin"] as const satisfies ReadonlyArray<Writer>;

/** A message in a thread: where it is, how it begins, and how the answer to it ended. */
export const OutlinedMessage = Schema.Struct({
  position: Schema.Int,
  who: Speaker.pick(WRITERS),
  /** Or it came while the agent worked. */
  beginsTurn: Schema.Boolean,
  /** The beginning, without signs of Markdown and on one line, as of the answer. */
  text: Schema.String,
  /** Of what the agent said last before the next message; empty if it said nothing. */
  answer: Schema.String,
});
export type OutlinedMessage = typeof OutlinedMessage.Type;

/** What is where in a thread, a page at a time. */
export const Outline = Schema.Struct({
  /** Up to which position there is more; 0 if there is not. */
  after: Schema.Int,
  /** Oldest first. */
  messages: Schema.Array(OutlinedMessage),
});
export type Outline = typeof Outline.Type;
