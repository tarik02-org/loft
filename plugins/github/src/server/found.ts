import * as Issues from "@distilled.cloud/github/issues";
import * as Pulls from "@distilled.cloud/github/pulls";
import * as Search from "@distilled.cloud/github/search";
import type {
  Found,
  Host,
  Issues as IssuesAdapter,
  ItemAt,
  PullSearch,
  RepositoryAt,
} from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { MYSELF, readBy } from "@loft/plugin-coding/contract/finding";
import type { HostSearch, Numbered } from "@loft/plugin-coding/contract/finding";
import { LISTED, MOST, tooMany } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";

import { authorOf, issueOf, itemOf, placeOf, repositoryOf, stateOf } from "./meant.ts";
import type { Quota } from "./quota.ts";

// Lists of GitHub know no words, and nobody's own: these are found by a search.

/** As many are read at the same time. */
const AT_ONCE = 8;

const UNLESS = {
  search: "GitHub was asked to search too often. Try again in a minute.",
  graphql: "GitHub takes no more GraphQL requests from this account for now.",
} as const;
/** Fails while GitHub takes no more of this. Asked all the same, it would refuse, and the account rest with all else. */
export const unlessSpent = (quota: Quota, { token }: Pick<RepositoryAt, "token">, what: keyof typeof UNLESS) =>
  Effect.flatMap(quota.isSpent(what, token), (isSpent) =>
    isSpent ? Effect.fail(new ForgeProblem({ reason: { _tag: "Unavailable" }, detail: UNLESS[what] })) : Effect.void,
  );

/** GitHub takes 30 searches in a minute, and counts them by themselves. */
export const searching = (quota: Quota, at: Pick<RepositoryAt, "token">) => unlessSpent(quota, at, "search");

/** Words alone: with signs, or in capitals, some mean something to GitHub, such as another repository. */
const wordsOf = (text: string): string =>
  text
    .replaceAll(/[^\p{L}\p{N}_.@/-]+/gu, " ")
    .replaceAll(/(?<=^|\s)-+/g, "")
    .replaceAll(/\b(?:AND|OR|NOT)\b/g, (word) => word.toLowerCase())
    .trim();

type Wanted = Pick<PullSearch, "state" | "text" | "isMine" | "awaitsMe">;
const search = Effect.fnUntraced(function* (
  quota: Quota,
  at: RepositoryAt,
  what: "pr" | "issue",
  { state, text = "", isMine = false, awaitsMe = false }: Wanted,
) {
  yield* searching(quota, at);
  const { owner, repo } = placeOf(at);
  const { items } = yield* Search.issuesAndPullRequests({
    q: [
      `repo:${owner}/${repo}`,
      `is:${what}`,
      `is:${state}`,
      ...(isMine ? [what === "pr" ? "author:@me" : "assignee:@me"] : []),
      ...(awaitsMe ? ["review-requested:@me"] : []),
      wordsOf(text),
    ]
      .join(" ")
      .trim(),
    sort: "updated",
    order: "desc",
    per_page: LISTED,
  });
  return items;
});

export const findIssues = (quota: Quota, at: RepositoryAt, wanted: Parameters<IssuesAdapter["list"]>[1]) =>
  Effect.map(search(quota, at, "issue", wanted), (items) => items.map(issueOf));

/** A search does not say their branches, so each is read. */
export const findPulls = (quota: Quota, at: RepositoryAt, wanted: Wanted) =>
  Effect.flatMap(search(quota, at, "pr", wanted), (items) =>
    Effect.forEach(items, ({ number }) => Effect.map(Pulls.get({ ...placeOf(at), pull_number: number }), itemOf), {
      concurrency: AT_ONCE,
    }),
  );

/** A value as it stands in a search, which it can't get out of. */
const quoted = (value: string): string => `"${value.replaceAll(/["\\]/g, "")}"`;
const CHECKS: Readonly<Record<string, string>> = { failing: "failure", pending: "pending", passing: "success" };
const REVIEWS: Readonly<Record<string, string>> = {
  approved: "approved",
  changesRequested: "changes_requested",
  required: "required",
};
const KNOWN = {
  pull: ["author", "assignee", "reviewer", "label", "checks", "review", "draft"],
  issue: ["author", "assignee", "label"],
} as const;

/** The same word again is one or the other, but for labels, of which it would be both, and reviews, where the last counts. */
const each = (word: string, values: ReadonlyArray<string>) => values.map((value) => `${word}:${value}`);
const saidAs = (all: Readonly<Record<string, string>>, values: ReadonlyArray<string>) =>
  values.flatMap((value) => all[value] ?? []);

/** What a search and the issue itself say of it, also where it is a pull request. */
const foundOf = (item: Issues.Issue | Search.IssueSearchResultItem): Numbered => {
  const { url, title, author, labels, updatedAt } = issueOf(item);
  return {
    kind: item.pull_request === undefined ? "issue" : "pull",
    url,
    title,
    author,
    labels,
    updatedAt,
    state: stateOf({ ...item, merged_at: item.pull_request?.merged_at ?? null }),
  };
};

const inSearch = (item: Search.IssueSearchResultItem) => {
  const { kind: _kind, ...said } = foundOf(item);
  return { ...said, number: item.number, repository: repositoryOf(item.repository_url) };
};

/** GitHub counts both together, and has pull requests among its issues. */
export const findNumber = (at: ItemAt) => Effect.map(Issues.get({ ...placeOf(at), issue_number: at.number }), foundOf);

/** What a person finds on all of GitHub, by what it says of each in a search. */
export const findWanted = Effect.fn("GitHub.find")(function* (quota: Quota, host: Host, wanted: HostSearch) {
  const { kind, text, inTitle = false, state, repositories, by } = wanted;
  const { of, unused } = readBy(by, KNOWN[kind]);
  const person = (word: string, logins: ReadonlyArray<string>) =>
    each(
      word,
      logins.map((login) => (login === MYSELF ? login : quoted(login))),
    );
  const [reviews, drafts] = kind === "pull" ? [of("review"), of("draft")] : [[], []];
  yield* searching(quota, host);
  const found = yield* Search.issuesAndPullRequests({
    q: [
      kind === "pull" ? "is:pr" : "is:issue",
      ...(state === undefined ? [] : [`is:${state}`]),
      ...each("repo", repositories.map(quoted)),
      ...person("author", of("author")),
      ...person("assignee", of("assignee")),
      ...(kind === "pull"
        ? [...person("review-requested", of("reviewer")), ...each("status", saidAs(CHECKS, of("checks")))]
        : []),
      ...(of("label").length === 0 ? [] : [`label:${of("label").map(quoted).join(",")}`]),
      ...(reviews.length === 1 ? each("review", saidAs(REVIEWS, reviews)) : []),
      ...(drafts.length === 1 ? [`draft:${drafts[0] === "draft"}`] : []),
      ...(inTitle ? ["in:title"] : []),
      wordsOf(text),
    ]
      .join(" ")
      .trim(),
    sort: "updated",
    order: "desc",
    per_page: LISTED,
  });
  return {
    total: found.total_count,
    isPartial: found.incomplete_results,
    unused: [...unused, ...(reviews.length > 1 ? (["review"] as const) : [])],
    items: found.items.map(inSearch),
  };
});

const PAGE = 100;
/** All that a search in GitHub's own words finds. */
export const findAll = Effect.fn("GitHub.findAll")(function* (quota: Quota, host: Host, query: string) {
  const pageOf = Effect.fnUntraced(function* (page: number) {
    yield* searching(quota, host);
    const found = yield* Search.issuesAndPullRequests({
      q: query,
      sort: "created",
      order: "asc",
      per_page: PAGE,
      page,
    });
    // It has a time for each search, and answers with what it has found by then.
    return found.incomplete_results
      ? yield* new ForgeProblem({
          reason: { _tag: "Unavailable" },
          detail: "GitHub did not get through all of this search.",
        })
      : found;
  });
  const { total_count: total, items } = yield* pageOf(1);
  if (total > MOST) {
    return yield* tooMany();
  }
  const others = yield* Effect.forEach(Array.from({ length: Math.ceil(total / PAGE) - 1 }), (_, index) =>
    Effect.map(pageOf(index + 2), (found) => found.items),
  );
  return [items, ...others].flat().map((item): Found => ({
    id: String(item.id),
    kind: item.pull_request === undefined ? "issue" : "pull",
    repository: repositoryOf(item.repository_url),
    number: item.number,
    url: item.html_url,
    title: item.title,
    author: authorOf(item.user),
    labels: issueOf(item).labels,
  }));
});
