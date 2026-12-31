import * as JsonText from "@loft/utils/JsonText";
import * as Fnv1a from "effect/encoding/Fnv1a";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { ProjectId } from "./Project.ts";

/** Whose view it is: that of a project, or, with `null`, what the person has everywhere. */
export const ViewOwner = Schema.NullOr(ProjectId);
export type ViewOwner = typeof ViewOwner.Type;

/** The most that one value may take as JSON, in characters. */
export const MAX_VIEW = 512 * 1024;
/** The most values of one owner, and the most they may take together, in bytes. What was changed long ago goes first. */
export const MAX_VIEWS = 5000;
export const MAX_VIEWS_SIZE = 16 * 1024 * 1024;

/** Such as what is folded or scrolled to, or a message half written. What it means only the app knows. */
export const ViewValue = Schema.Struct({
  /** The tab it is in, by its ID in the layout; empty for what is in none. */
  tab: Schema.String,
  key: Schema.String,
  /** JSON as text; `null` for one that is as at first again. PostgreSQL's own JSON refuses some characters. */
  value: Schema.NullOr(Schema.String),
});
export type ViewValue = typeof ViewValue.Type;

/** Stands for a value that is stored, to tell it from another one; `null` where there is none. */
export const ViewMark = Schema.NullOr(Schema.Finite);
export type ViewMark = typeof ViewMark.Type;
export const markOf = (value: string | null): ViewMark => (value === null ? null : Fnv1a.hash32(value));
/** The most that are told of one value. */
export const MAX_KNOWN = 25;

/**
 * Where the others are of a draft that was written in two places which knew nothing of each other: a list, the last one
 * at its end. The person says which one it is to be.
 */
export const othersOf = (key: string): string => `other/${key}`;
const Others = Schema.fromJsonString(Schema.Array(Schema.Json));
const decodeOthers = Schema.decodeUnknownOption(Others);
/** Each as the text that it has as a draft. */
export const othersIn = (text: string | null): ReadonlyArray<string> =>
  Option.getOrElse(decodeOthers(text), () => []).map(JsonText.of);
/** With one more, which is the last then. */
export const withOther = (others: ReadonlyArray<string>, one: string): ReadonlyArray<string> => [
  ...others.filter((other) => other !== one),
  one,
];
export const textOfOthers = (others: ReadonlyArray<string>): string => `[${others.join(",")}]`;

/** One as it is sent to be saved. What is stored is read without these limits: a view that opened yesterday still does. */
export const SaveViewValue = Schema.Struct({
  // Both are in an index, which has no room for long ones.
  tab: ViewValue.fields.tab.check(Schema.isMaxLength(500)),
  key: ViewValue.fields.key.check(Schema.isMinLength(1), Schema.isMaxLength(1000)),
  value: Schema.NullOr(Schema.String.check(Schema.isMaxLength(MAX_VIEW))),
  /**
   * Of a draft: what may be stored without anybody else having written there, which are what the page heard last and what
   * it sent since. If it is something else, both are kept.
   */
  known: Schema.optionalKey(Schema.Array(ViewMark).check(Schema.isMaxLength(MAX_KNOWN))),
});
export type SaveViewValue = typeof SaveViewValue.Type;
export const canBeSaved = Schema.is(SaveViewValue);

/**
 * What the server says of some values has a number, and one that it says later has a higher one. Answers do not come in
 * that order, so a page believes the higher one.
 */
export const SaidAt = Schema.Finite;
/** All values there are, or those that another page has changed. */
export const ViewNews = Schema.Struct({ isAll: Schema.Boolean, at: SaidAt, values: Schema.Array(ViewValue) });
export type ViewNews = typeof ViewNews.Type;
/** What was saved is there from this number on, and this is otherwise than the page has it. */
export const ViewsSaved = Schema.Struct({ at: SaidAt, otherwise: Schema.Array(ViewValue) });
export type ViewsSaved = typeof ViewsSaved.Type;

/** The page that asks: it is not told of its own changes. */
export const PageId = Schema.String.check(Schema.isMaxLength(100));
export type PageId = typeof PageId.Type;

/** How many values are saved at once. */
export const MAX_SAVED = 200;
