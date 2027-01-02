import * as Schema from "effect/Schema";

import { ItemList, ItemRef, Label, Person, PullState, RepositoryName, Status } from "./Forge.ts";

// A search of a whole host, by what a list is narrowed down by: also for what is over, or concerns others.

/** What a search can be narrowed down by, beside words. No host knows all of these. */
export const FoundBy = Schema.Literals([
  "author",
  "assignee",
  "reviewer",
  "label",
  "checks",
  "review",
  "draft",
  "status",
  "priority",
]);
export type FoundBy = typeof FoundBy.Type;

/** Of `author`, `assignee` and `reviewer`: the person of the account. */
export const MYSELF = "@me";

const Values = Schema.Array(Schema.NonEmptyString);
export const HostSearch = Schema.Struct({
  kind: ItemRef.fields.kind,
  text: Schema.String,
  /** Whether the words have to be in the title, and not only somewhere in it. */
  inTitle: Schema.optionalKey(Schema.Boolean),
  /** What is merged is closed as well. Both without it. */
  state: Schema.optionalKey(ItemList),
  /** In any of these, or anywhere. */
  repositories: Schema.Array(RepositoryName),
  /** One of the values, for each of them. */
  by: Schema.Record(FoundBy, Schema.optionalKey(Values)),
});
export type HostSearch = typeof HostSearch.Type;

/** What is said of a pull request or an issue that was found. */
export const FoundItem = Schema.Struct({
  ref: ItemRef,
  url: Schema.String,
  title: Schema.String,
  author: Schema.NullOr(Person),
  labels: Schema.Array(Label),
  updatedAt: Schema.Finite,
  state: PullState,
  status: Schema.optionalKey(Status),
});
export type FoundItem = typeof FoundItem.Type;

/** The same as its adapter says it, where the kind is known only from the answer. */
export type Numbered = Omit<FoundItem, "ref"> & Pick<ItemRef, "kind">;

const answer = {
  /** How many there are; none where the host does not count them. */
  total: Schema.NullOr(Schema.Int),
  /** Whether the host has not got through all of it. */
  isPartial: Schema.Boolean,
  /** What the host can't search by, so that more is found than was wanted. */
  unused: Schema.Array(FoundBy),
};
/** The first of them, the last changed first. */
export const HostFound = Schema.Struct({ ...answer, items: Schema.Array(FoundItem) });
export type HostFound = typeof HostFound.Type;

/** What an adapter answers, which knows nothing of accounts. */
export interface UnplacedFound extends Omit<HostFound, "items"> {
  readonly items: ReadonlyArray<Omit<FoundItem, "ref"> & Pick<ItemRef, "repository" | "number">>;
}

/** The values for one of them, and what was chosen of all that is not in `known`. */
export const readBy = (by: HostSearch["by"], known: ReadonlyArray<FoundBy>) => ({
  of: (one: FoundBy): ReadonlyArray<string> => by[one] ?? [],
  unused: FoundBy.literals.filter((one) => !known.includes(one) && (by[one] ?? []).length > 0),
});
