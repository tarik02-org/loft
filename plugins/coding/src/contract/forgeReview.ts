import * as Schema from "effect/Schema";

import { PicturePlace } from "@loft/domain/LineComment";

import { Person } from "./forgeBase.ts";

export const CheckState = Schema.Literals([
  "pending",
  /** It waits for a person. */
  "waiting",
  "success",
  "failure",
  "cancelled",
  "skipped",
  "neutral",
]);
export type CheckState = typeof CheckState.Type;

export const Check = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  state: CheckState,
  description: Schema.NullOr(Schema.String),
  url: Schema.NullOr(Schema.String),
  /** Milliseconds it took; none while that is not known. */
  took: Schema.NullOr(Schema.Finite),
  /** Whether its output can be read here. */
  hasLog: Schema.Boolean,
  /** Whether its host can run it again by itself. */
  canRunAgain: Schema.optionalKey(Schema.Boolean),
  /** The number of the run or the pipeline that it is a part of, if it is of one. */
  run: Schema.optionalKey(Schema.Int),
});
export type Check = typeof Check.Type;

/** All checks as one. One that failed counts before the others are done. */
export const Checked = Schema.Literals(["pending", "passing", "failing"]);
export type Checked = typeof Checked.Type;

/** What each state makes of all of them. A host that has another one has to say here what it means. */
const COMES_TO: Readonly<Record<CheckState, Checked | null>> = {
  pending: "pending",
  waiting: "pending",
  success: "passing",
  failure: "failing",
  cancelled: "failing",
  skipped: null,
  neutral: "passing",
};

export const hasFailed = ({ state }: Pick<Check, "state">): boolean => COMES_TO[state] === "failing";

export const checkedOf = (checks: ReadonlyArray<Pick<Check, "state">>): Checked | null => {
  const all = new Set(checks.map(({ state }) => COMES_TO[state]));
  return (["failing", "pending", "passing"] as const).find((one) => all.has(one)) ?? null;
};

/** What reviewers say of it as a whole. */
export const Reviewed = Schema.Literals(["approved", "changesRequested", "required"]);
export type Reviewed = typeof Reviewed.Type;

/** How somebody can feel about a comment, as GitHub has it. */
export const Feeling = Schema.Literals(["up", "down", "laugh", "hooray", "confused", "heart", "rocket", "eyes"]);
export type Feeling = typeof Feeling.Type;

/** How many feel so. Who they are is asked for by itself. */
export const Reaction = Schema.Struct({ feeling: Feeling, count: Schema.Int });
export type Reaction = typeof Reaction.Type;

/** The same with who they are. */
export const Reactors = Schema.Struct({
  feeling: Feeling,
  people: Schema.Array(Schema.String),
  /** Whether the account is one of them. */
  isMine: Schema.Boolean,
});
export type Reactors = typeof Reactors.Type;

export const Comment = Schema.Struct({
  id: Schema.String,
  author: Schema.NullOr(Person),
  /** Markdown. */
  body: Schema.String,
  at: Schema.Finite,
  url: Schema.NullOr(Schema.String),
  /** There, also without any, where its host has reactions to it. */
  reactions: Schema.optionalKey(Schema.Array(Reaction)),
  /** For one that its author can't delete there, or neither delete nor edit: `asItIs`. */
  stays: Schema.optionalKey(Schema.Literals(["there", "asItIs"])),
});
export type Comment = typeof Comment.Type;

/** What was said about a pull request or an issue. */
export const Entry = Schema.Union([
  Schema.TaggedStruct("Said", { comment: Comment }),
  Schema.TaggedStruct("Reviewed", {
    comment: Comment,
    verdict: Schema.Literals(["approved", "changesRequested", "commented", "dismissed"]),
  }),
  /** About lines of a file, or about all of it. */
  Schema.TaggedStruct("Discussion", {
    id: Schema.String,
    path: Schema.String,
    line: Schema.NullOr(Schema.Int),
    /** Whether it is about the file as a whole. Without it, one that has no line has lost it. */
    isOnFile: Schema.optionalKey(Schema.Literal(true)),
    /** For one on a place in a picture, which is on the file too, as an older Loft knows only that. */
    place: Schema.optionalKey(PicturePlace),
    /** Of which code the line is: as it was before the changes, or as it is with them. */
    side: Schema.Literals(["old", "new"]),
    /** The changes down to that line, as they were when somebody said it. Not all hosts keep them. */
    hunk: Schema.optionalKey(Schema.String),
    isResolved: Schema.Boolean,
    /** The code is another one by now. */
    isOutdated: Schema.Boolean,
    /** The first one, and the answers. */
    comments: Schema.Array(Comment),
  }),
]);
export type Entry = typeof Entry.Type;

/** All comments of an entry; the first one is why it is there. */
export const commentsOf = (entry: Entry): ReadonlyArray<Comment> =>
  entry._tag === "Discussion" ? entry.comments : [entry.comment];
