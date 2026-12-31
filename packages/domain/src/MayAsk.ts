import * as Schema from "effect/Schema";

import { ProjectId } from "./Project.ts";
import { ThreadId } from "./Thread.ts";
import { Known, Who } from "./Who.ts";

export const MayAskId = Schema.String.check(Schema.isPattern(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/)).pipe(
  Schema.brand("MayAskId"),
);
export type MayAskId = typeof MayAskId.Type;

const LONGEST_WORDS = 500;
const MOST_ACCOUNTS = 20;
export const LONGEST_TAG = 50;

/** What the person calls some of their contacts, such as `work`. It lets these ask for whatever is said for it. */
export const Tag = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(LONGEST_TAG)).pipe(
  Schema.brand("Tag"),
);
export type Tag = typeof Tag.Type;

/** What the person calls somebody. */
const Called = Schema.NonEmptyString.check(Schema.isMaxLength(200));

/** Whom a word of the person is for. */
export const ForWhom = Schema.Union([
  /** These accounts and nothing else: another one of the same person is none of them. */
  Schema.TaggedStruct("Accounts", {
    name: Called,
    accounts: Schema.Array(Known).check(Schema.isMinLength(1), Schema.isMaxLength(MOST_ACCOUNTS)),
  }),
  /** Whoever has the tag as they ask. */
  Schema.TaggedStruct("Tag", { tag: Tag }),
]);
export type ForWhom = typeof ForWhom.Type;

/** An account with a tag, and what the person called whose it is as they gave it. */
export const Tagged = Schema.Struct({ tag: Tag, name: Schema.String, who: Who });
export type Tagged = typeof Tagged.Type;
/** The accounts of a contact, which get a tag together. Whichever they have joined to it later has none. */
export const GiveTag = Schema.Struct({
  tag: Tag,
  name: Called,
  accounts: Schema.Array(Who).check(Schema.isMinLength(1), Schema.isMaxLength(MOST_ACCOUNTS)),
});
export type GiveTag = typeof GiveTag.Type;
export const TakeTag = Schema.Struct({ tag: Tag, accounts: Schema.Array(Who) });
export type TakeTag = typeof TakeTag.Type;

/** What the person has said that somebody else may ask agents for, in their words. */
export const SaveMayAsk = Schema.Struct({
  /** It is made anew by an ID that is not there yet. */
  id: MayAskId,
  words: Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_WORDS)),
  whom: ForWhom,
  /** Where: in this project with all inside it, or everywhere. */
  projectId: Schema.NullOr(ProjectId),
});
export type SaveMayAsk = typeof SaveMayAsk.Type;

export const MayAsk = Schema.Struct({
  ...SaveMayAsk.fields,
  words: Schema.String,
  /** Those that it covers now, by which it goes and by nothing else. */
  accounts: Schema.Array(Known),
  saidAt: Schema.Finite,
  /** How often something was done by it, as far as the threads are there. */
  used: Schema.Int,
  lastUsed: Schema.NullOr(Schema.Struct({ at: Schema.Finite, threadId: ThreadId })),
});
export type MayAsk = typeof MayAsk.Type;
