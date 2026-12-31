import { among, facetOf, fits, named, valueOf } from "@loft/plugin/client/facets";
import type { Facet } from "@loft/plugin/client/facets";
import * as SearchWords from "@loft/utils/SearchWords";

import { nameOf } from "../contract/Forge.ts";
import type { Forge, MyIssue, MyPull } from "../contract/Forge.ts";
import { MYSELF } from "../contract/finding.ts";
import type { FoundBy } from "../contract/finding.ts";

// What a person can narrow a list of a host down by, and what of it a whole host is searched by.

/** One that not all hosts say in their lists, or can be searched by. */
export interface HostFacet<One> extends Facet<One> {
  /** For what hosts leave out of lists: whether one has said it, and what that is called. */
  readonly said?: { readonly what: string; readonly isBy: (one: One) => boolean };
  /** What a whole host is searched by for one of the values. Nothing where no host can be. */
  readonly finds?: (value: string) => readonly [by: FoundBy, value: string] | undefined;
}
const finds =
  (by: FoundBy) =>
  (value: string): readonly [FoundBy, string] => [by, value];

const WHY = [
  { id: "asked", name: "Review requested" },
  { id: "own", name: "Yours" },
  { id: "other", name: "Others" },
];
const CHECKS = [
  { id: "failing", name: "Failed" },
  { id: "pending", name: "Running" },
  { id: "passing", name: "Passed" },
];
const MERGING = [
  { id: "possible", name: "Ready" },
  { id: "conflicts", name: "Conflicts" },
  { id: "blocked", name: "Blocked" },
];
const DRAFT = [
  { id: "draft", name: "Draft" },
  { id: "open", name: "Ready for review" },
];
const REVIEWS = [
  { id: "approved", name: "Approved" },
  { id: "changesRequested", name: "Changes requested" },
  { id: "required", name: "Waiting for a review" },
];
const YOU = { id: MYSELF, name: "You" };

export const PULL_FACETS: ReadonlyArray<HostFacet<MyPull>> = [
  {
    id: "checks",
    name: "Checks",
    all: CHECKS,
    of: ({ checked = null }) => among(CHECKS)(checked),
    said: { what: "checks", isBy: ({ checked }) => checked !== undefined },
    finds: finds("checks"),
  },
  {
    id: "review",
    name: "Review",
    all: REVIEWS,
    of: ({ reviewed = null }) => among(REVIEWS)(reviewed),
    said: { what: "reviews", isBy: ({ reviewed }) => reviewed !== undefined },
    finds: finds("review"),
  },
  {
    id: "merging",
    name: "Merging",
    all: MERGING,
    of: ({ merging }) => among(MERGING)(merging),
    said: { what: "merge state", isBy: ({ merging }) => merging !== "unknown" },
  },
  { id: "state", name: "State", all: DRAFT, of: ({ state }) => among(DRAFT)(state), finds: finds("draft") },
  {
    id: "why",
    name: "Reason",
    all: WHY,
    of: ({ why }) => among(WHY)(why),
    finds: (why) => (why === "asked" ? ["reviewer", MYSELF] : why === "own" ? ["author", MYSELF] : undefined),
  },
  {
    id: "author",
    name: "Author",
    of: ({ author, why }) => (why === "own" ? [YOU] : author === null ? [] : [named(author.login)]),
    finds: finds("author"),
  },
  { id: "label", name: "Label", of: ({ labels }) => labels.map(({ name }) => named(name)), finds: finds("label") },
];

const ISSUE_WHY = [
  { id: "assigned", name: "Assigned to you" },
  { id: "own", name: "Created by you" },
];
export const ISSUE_FACETS: ReadonlyArray<HostFacet<MyIssue>> = [
  {
    id: "why",
    name: "Reason",
    all: ISSUE_WHY,
    of: ({ why }) => among(ISSUE_WHY)(why),
    finds: (why) => [why === "assigned" ? "assignee" : "author", MYSELF],
  },
  {
    id: "status",
    name: "Status",
    of: ({ status }) => (status === undefined ? [] : [named(status.name)]),
    finds: finds("status"),
  },
  { id: "label", name: "Label", of: ({ labels }) => labels.map(({ name }) => named(name)), finds: finds("label") },
  {
    id: "priority",
    name: "Priority",
    of: ({ priority }) => (priority === undefined ? [] : [named(priority)]),
    finds: finds("priority"),
  },
  {
    id: "assignee",
    name: "Assigned to",
    of: ({ assignees = [] }) => assignees.map(({ login }) => named(login)),
    finds: finds("assignee"),
  },
];

/** How many are left out only because their host has not said that of them. */
export const unsaid = <One>(
  facets: ReadonlyArray<HostFacet<One>>,
  all: ReadonlyArray<One>,
  chosen: ReadonlyArray<string>,
): ReadonlyArray<{ readonly what: string; readonly count: number }> => {
  const wanted = new Set(chosen.map(facetOf));
  return facets.flatMap(({ id, said }) => {
    if (said === undefined || !wanted.has(id)) {
      return [];
    }
    const others = chosen.filter((other) => facetOf(other) !== id);
    const count = all.filter((one) => !said.isBy(one) && fits(facets, one, others)).length;
    return count === 0 ? [] : [{ what: said.what, count }];
  });
};

/**
 * What was chosen, as a host is searched by it for one of its accounts, and the names of what no host can be searched by.
 * Of one kind there is only one: a search has no "either their own, or one that asks for their review".
 */
export function searchedBy<One>(facets: ReadonlyArray<HostFacet<One>>, chosen: ReadonlyArray<string>, login: string) {
  const by = new Map<FoundBy, { readonly about: string; readonly values: ReadonlyArray<string> }>();
  const unused: Array<string> = [];
  for (const { id, name, said, finds: findsBy } of facets) {
    const about = said?.what ?? name.toLowerCase();
    const found = chosen.filter((one) => facetOf(one) === id).map((one) => findsBy?.(valueOf(one)));
    const [first] = found;
    const known = found.filter((one) => one !== undefined);
    if (
      first !== undefined &&
      known.length === found.length &&
      known.every(([kind]) => kind === first[0]) &&
      !by.has(first[0])
    ) {
      by.set(first[0], { about, values: known.map(([, value]) => (value === login ? MYSELF : value)) });
    } else if (found.length > 0) {
      unused.push(about);
    }
  }
  return {
    by: Object.fromEntries(Array.from(by, ([kind, { values }]) => [kind, values])),
    unused,
    /** What it was chosen as, for what a host answers that it can't search by. */
    nameOf: (kind: FoundBy): string => by.get(kind)?.about ?? kind,
  };
}

/** What words are looked for in. */
export const textOf = (one: MyPull | MyIssue, forge: Forge | undefined): string =>
  [
    one.title,
    nameOf(one.ref, forge),
    "head" in one ? one.head : null,
    one.author?.login,
    one.author?.name,
    ...one.labels.map(({ name }) => name),
  ]
    .filter((part) => part !== null && part !== undefined)
    .join(" ");

export const hasWords = (text: string, words: string): boolean => SearchWords.areIn(text, SearchWords.of(words));
