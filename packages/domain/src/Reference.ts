import { BranchId, ThreadId } from "./Thread.ts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Step } from "./Citation.ts";
import { ItemPlace } from "./Search.ts";
import { Speaker } from "./Speaker.ts";

/**
 * Some of a text in a thread. Items never change and a position names one of them, so it is the same for good,
 * whichever version of the conversation is shown.
 *
 * `start` and `end` count the UTF-16 code units of the whole text at `path`, as `threads.content` answers it, and not
 * of the beginning that a head has: `text.slice(start, end)` in JavaScript. They never part what people see as one
 * sign, such as an emoji of several characters or a letter with its accent.
 */
export const Fragment = Schema.Struct({
  threadId: ThreadId,
  position: Schema.Int,
  /** The text in the item, as a JSON Pointer: `/text`, `/thinking`, `/toolCalls/0/arguments/command`. */
  path: Schema.String,
  start: Schema.Int,
  end: Schema.Int,
});
export type Fragment = typeof Fragment.Type;

/** A place in a thread with what stands there, which says something also when the thread is gone. */
export const Reference = Schema.Struct({
  ...Fragment.fields,
  /** As they are shown, so without the signs of Markdown. */
  words: Schema.String,
  who: Speaker,
  /** When they were said, in milliseconds since the epoch. */
  at: Schema.Finite,
  /** Of words that a message there quotes: as a `Citation` has it. */
  way: Schema.optionalKey(Schema.Array(Step)),
});
export type Reference = typeof Reference.Type;

/** What the app needs to show a reference. */
export const ShownReference = Schema.Struct({
  reference: Reference,
  place: ItemPlace,
  /** Which one it is of all that are the same in its text, from 0 on. */
  nth: Schema.Int,
  /** It is all of the text. */
  isWhole: Schema.Boolean,
  /** The branch that shows it, if the thread shows another version now. */
  branchId: Schema.NullOr(BranchId),
});
export type ShownReference = typeof ShownReference.Type;

/** Words that somebody selected in a thread; all of the text there without any. */
export const Selected = Schema.Struct({
  threadId: ThreadId,
  place: ItemPlace,
  /** Which of the texts there, if that is known: a call has several. */
  path: Schema.optionalKey(Schema.String),
  words: Schema.optionalKey(Schema.String),
  /** Which one of those that are the same in that place, from 0 on. */
  nth: Schema.optionalKey(Schema.Int),
});
export type Selected = typeof Selected.Type;

const decodeFragment = Schema.decodeUnknownOption(Fragment);
const ID = /^(?<threadId>[\w-]+)\/(?<position>\d+)(?<path>\/.+)\/(?<start>\d+)-(?<end>\d+)$/;

/** In links: `<thread>/42/text/12-40`. */
export const fragmentId = ({ threadId, position, path, start, end }: Fragment): string =>
  `${threadId}/${position}${path}/${start}-${end}`;

export function parseFragmentId(id: string): Fragment | undefined {
  const { threadId, position, path, start, end } = ID.exec(id)?.groups ?? {};
  // More digits than a number has may be there.
  return Option.getOrUndefined(
    decodeFragment({ threadId, position: Number(position), path, start: Number(start), end: Number(end) }),
  );
}

/** A whole message in a thread, or one of its texts without a character range. */
export const MessagePlace = Schema.Struct({
  threadId: ThreadId,
  position: Schema.Int,
  path: Schema.optionalKey(Schema.String),
});
export type MessagePlace = typeof MessagePlace.Type;

const decodeMessagePlace = Schema.decodeUnknownOption(MessagePlace);
const PLACE_ID = /^(?<threadId>[\w-]+)\/(?<position>\d+)(?<path>\/.+)?$/;

/** Parses `<thread>/42` or `<thread>/42/text`, excluding full fragment IDs that carry a range. */
export function parseMessagePlace(id: string): MessagePlace | undefined {
  if (parseFragmentId(id) !== undefined) {
    return undefined;
  }
  const { threadId, position, path } = PLACE_ID.exec(id)?.groups ?? {};
  if (threadId === undefined || position === undefined) {
    return undefined;
  }
  return Option.getOrUndefined(
    decodeMessagePlace({ threadId, position: Number(position), ...(path === undefined ? {} : { path }) }),
  );
}
