import * as Schema from "effect/Schema";

import { ProjectId } from "./Project.ts";
import { ThreadId } from "./Thread.ts";
import { Known } from "./Who.ts";

export const MayAskId = Schema.String.check(Schema.isPattern(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/)).pipe(
  Schema.brand("MayAskId"),
);
export type MayAskId = typeof MayAskId.Type;

const LONGEST_WORDS = 500;
const MOST_ACCOUNTS = 20;

/** What the person has said that somebody else may ask agents for, in their words. */
export const SaveMayAsk = Schema.Struct({
  /** It is made anew by an ID that is not there yet. */
  id: MayAskId,
  words: Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_WORDS)),
  /** What the person calls whoever it is for. */
  name: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  /** By which it goes, and by nothing else: another account of the same person is none of them. */
  accounts: Schema.Array(Known).check(Schema.isMinLength(1), Schema.isMaxLength(MOST_ACCOUNTS)),
  /** Where: in this project with all inside it, or everywhere. */
  projectId: Schema.NullOr(ProjectId),
});
export type SaveMayAsk = typeof SaveMayAsk.Type;

export const MayAsk = Schema.Struct({
  ...SaveMayAsk.fields,
  words: Schema.String,
  name: Schema.String,
  accounts: Schema.Array(Known),
  saidAt: Schema.Finite,
  /** How often something was done by it, as far as the threads are there. */
  used: Schema.Int,
  lastUsed: Schema.NullOr(Schema.Struct({ at: Schema.Finite, threadId: ThreadId })),
});
export type MayAsk = typeof MayAsk.Type;
