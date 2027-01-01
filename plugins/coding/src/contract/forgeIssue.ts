import * as Schema from "effect/Schema";

import { ItemList, ItemRef, Person, itemFields } from "./forgeBase.ts";
import type { PullItem } from "./forgePull.ts";
import { Entry } from "./forgeReview.ts";

const IssueState = Schema.Literals(["open", "closed"]);

/** Where an issue is in the workflow of its project: its name is the project's own, the stage is what it means. */
export const Status = Schema.Struct({ name: Schema.String, stage: Schema.Literals(["todo", "doing", "done"]) });
export type Status = typeof Status.Type;

/** An issue is `closed` once its status is `done`, where it has one. */
export const IssueItem = Schema.Struct({
  ...itemFields,
  state: IssueState,
  // Only of hosts that have them.
  status: Schema.optionalKey(Status),
  type: Schema.optionalKey(Schema.String),
  priority: Schema.optionalKey(Schema.String),
  /** Not all hosts say it in lists. */
  assignees: Schema.optionalKey(Schema.Array(Person)),
});
export type IssueItem = typeof IssueItem.Type;

/** An open one in a list over everything, as somebody has to do with it: it is assigned to them, or they made it. */
export const MyIssue = Schema.Struct({
  ...IssueItem.fields,
  hasOpenPull: Schema.optionalKey(Schema.Boolean),
  why: Schema.Literals(["assigned", "own"]),
});
export type MyIssue = typeof MyIssue.Type;

/** Lists and tabs have both. */
export const isPull = (one: PullItem | IssueItem): one is PullItem => one.ref.kind === "pull";

/** An issue as others speak of it. */
export const RelatedIssue = Schema.Struct({
  ref: ItemRef,
  url: Schema.String,
  title: Schema.String,
  state: IssueState,
  status: Schema.optionalKey(Status),
});
export type RelatedIssue = typeof RelatedIssue.Type;

/** A way from one status to another that is open now. */
export const Move = Schema.Struct({ id: Schema.String, name: Schema.String, to: Status });
export type Move = typeof Move.Type;

export const Issue = Schema.Struct({
  ...IssueItem.fields,
  body: Schema.String,
  assignees: Schema.Array(Person),
  entries: Schema.Array(Entry),
  // Only of hosts that have them.
  moves: Schema.optionalKey(Schema.Array(Move)),
  parent: Schema.optionalKey(RelatedIssue),
  /** `how` is said of this one: `blocks`, `is blocked by`. */
  relations: Schema.optionalKey(Schema.Array(Schema.Struct({ how: Schema.String, issue: RelatedIssue }))),
});
export type Issue = typeof Issue.Type;

/** What issues are in, on hosts without repositories. */
export const Project = Schema.Struct({ key: Schema.String, name: Schema.String });
export type Project = typeof Project.Type;

/** Somebody who can be given an issue. */
export const Candidate = Schema.Struct({ id: Schema.String, person: Person });
export type Candidate = typeof Candidate.Type;

/** Which issues of a whole host are wanted. */
export const IssueSearch = Schema.Struct({
  state: Schema.optionalKey(ItemList),
  /** Only those of the account. */
  isMine: Schema.optionalKey(Schema.Boolean),
  project: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
});
export type IssueSearch = typeof IssueSearch.Type;

const Names = Schema.Struct({
  add: Schema.Array(Schema.NonEmptyString),
  remove: Schema.Array(Schema.NonEmptyString),
});

/** What a person changes of a pull request or an issue. Only what is there is changed. */
export const ItemChange = Schema.Struct({
  title: Schema.optionalKey(Schema.NonEmptyString),
  body: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(ItemList),
  /** As the host writes them. */
  labels: Schema.optionalKey(Names),
  /** By their handles, as reviewers are. */
  assignees: Schema.optionalKey(Names),
  // Only a pull request has these.
  reviewers: Schema.optionalKey(Names),
  base: Schema.optionalKey(Schema.NonEmptyString),
  isDraft: Schema.optionalKey(Schema.Boolean),
});
export type ItemChange = typeof ItemChange.Type;
