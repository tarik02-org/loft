import { CallId } from "./CallId.ts";
import * as Schema from "effect/Schema";

import { ThreadId } from "./Thread.ts";
import { ProjectId } from "./Project.ts";
import { Speaker } from "./Speaker.ts";

export const MAX_WORDS = 200;

export const SearchFor = Schema.Struct({
  /** A text is found if it has all of them, also as parts of its words. */
  words: Schema.String.check(Schema.isMaxLength(MAX_WORDS)),
  /** Only what they said, so no titles. */
  who: Schema.optionalKey(Speaker),
  /** Only in these. */
  projectIds: Schema.optionalKey(Schema.Array(ProjectId)),
});
export type SearchFor = typeof SearchFor.Type;

/** A part of a text around what was found. */
export const Snippet = Schema.Struct({
  text: Schema.String,
  /** Where the words are in it. */
  marks: Schema.Array(Schema.Struct({ start: Schema.Int, end: Schema.Int })),
});
export type Snippet = typeof Snippet.Type;

const position = Schema.Int;
/** Where something is in a thread: a part of the item at a position. What a call answered is at the call. */
export const ItemPlace = Schema.Union([
  Schema.TaggedStruct("Text", { position }),
  Schema.TaggedStruct("Thought", { position }),
  Schema.TaggedStruct("Error", { position }),
  Schema.TaggedStruct("Call", { position, callId: CallId }),
  /** One of what woke the thread there, by its number. */
  Schema.TaggedStruct("Happening", { position, index: Schema.Int }),
]);
export type ItemPlace = typeof ItemPlace.Type;

export const Hit = Schema.Struct({
  place: ItemPlace,
  who: Speaker,
  /** Milliseconds since the epoch. */
  at: Schema.Finite,
  snippet: Snippet,
});
export type Hit = typeof Hit.Type;

export const FoundThread = Schema.Struct({
  threadId: ThreadId,
  /** Its title, with the name of its project, has the words. */
  isNamed: Schema.Boolean,
  /** The newest ones. */
  hits: Schema.Array(Hit),
  /** How many others there are in it. */
  more: Schema.Int,
});
export type FoundThread = typeof FoundThread.Type;

export const Found = Schema.Struct({
  /** Those with a fitting title first, then by their newest hit. */
  threads: Schema.Array(FoundThread),
  /** There is more than this. */
  isCut: Schema.Boolean,
});
export type Found = typeof Found.Type;

/** What is looked for in one thread, as it stands there: all words in a row. */
export const FindInThread = Schema.Struct({
  threadId: ThreadId,
  words: Schema.String.check(Schema.isMaxLength(MAX_WORDS)),
});
export type FindInThread = typeof FindInThread.Type;

/** How often it is in one place of the thread. */
export const Match = Schema.Struct({ place: ItemPlace, count: Schema.Int });
export type Match = typeof Match.Type;
