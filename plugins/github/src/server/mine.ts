import { Query } from "@distilled.cloud/core/query";
import { GitHub } from "@distilled.cloud/github/GraphQL";
import * as Search from "@distilled.cloud/github/search";
import type { Listing, UnplacedMine, UnplacedMyIssue } from "@loft/plugin-coding/contract/Adapters";
import type { Checked, MyPull, Reviewed } from "@loft/plugin-coding/contract/Forge";
import { LISTED } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";

import { authorOf, issueOf, labelsOf, repositoryOf, time } from "./meant.ts";

const readOwn = Query.fn(() =>
  GitHub.viewer()
    .pullRequests({ first: LISTED, states: ["OPEN"], orderBy: { field: "UPDATED_AT", direction: "DESC" } })
    .pipe(
      Query.map((pull) => ({
        number: pull.number,
        url: pull.url,
        title: pull.title,
        isDraft: pull.isDraft,
        updatedAt: pull.updatedAt,
        head: pull.headRefName,
        repository: pull.repository.nameWithOwner,
        mergeable: pull.mergeable,
        standing: pull.mergeStateStatus,
        checks: pull.statusCheckRollup.state,
        review: pull.reviewDecision,
        labels: pull.labels({ first: 20 }).pipe(Query.map((label) => ({ name: label.name, color: label.color }))),
      })),
    ),
);

const CHECKED: Readonly<Record<string, Checked>> = {
  SUCCESS: "passing",
  PENDING: "pending",
  EXPECTED: "pending",
  FAILURE: "failing",
  ERROR: "failing",
};
export const checkedAs = (state: string | null): Checked | null => (state === null ? null : (CHECKED[state] ?? null));
const REVIEWED: Readonly<Record<string, Reviewed>> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changesRequested",
  REVIEW_REQUIRED: "required",
};
const mergingOf = (mergeable: string, standing: string): MyPull["merging"] =>
  mergeable === "CONFLICTING"
    ? "conflicts"
    : standing === "BLOCKED"
      ? "blocked"
      : mergeable === "MERGEABLE"
        ? "possible"
        : "unknown";

/** Only GraphQL says in a list how checks are. It can be asked for the person's own ones, but not for what a search finds. */
const own = Effect.map(readOwn(), (pulls): Listing<UnplacedMine> => ({
  isPartial: false,
  items: pulls.map(({ isDraft, updatedAt, mergeable, standing, checks, review, labels, ...pull }): UnplacedMine => ({
    ...pull,
    author: null,
    updatedAt: time(updatedAt),
    state: isDraft ? "draft" : "open",
    why: "own",
    labels: labelsOf(labels ?? []),
    checked: checkedAs(checks),
    reviewed: review === null ? null : (REVIEWED[review] ?? null),
    merging: mergingOf(mergeable, standing),
  })),
}));

const found = (why: MyPull["why"], words: string) =>
  Search.issuesAndPullRequests({
    q: `is:pr is:open archived:false ${words}`,
    sort: "updated",
    order: "desc",
    per_page: LISTED,
  }).pipe(
    Effect.map(({ items, incomplete_results: isPartial }): Listing<UnplacedMine> => ({
      isPartial,
      items: items.map((item): UnplacedMine => ({
        number: item.number,
        url: item.html_url,
        title: item.title,
        author: authorOf(item.user),
        updatedAt: time(item.updated_at),
        state: item.draft === true ? "draft" : "open",
        repository: repositoryOf(item.repository_url),
        head: null,
        why,
        labels: labelsOf(item.labels),
        merging: "unknown",
      })),
    })),
  );

const issues = (why: UnplacedMyIssue["why"], words: string) =>
  Search.issuesAndPullRequests({
    q: `is:issue is:open archived:false ${words}`,
    sort: "updated",
    order: "desc",
    per_page: LISTED,
  }).pipe(
    Effect.map(({ items, incomplete_results: isPartial }): Listing<UnplacedMyIssue> => ({
      isPartial,
      items: items.map((item) => Object.assign(issueOf(item), { why, repository: repositoryOf(item.repository_url) })),
    })),
  );

const joined = <One>(all: ReadonlyArray<Listing<One>>): Listing<One> => ({
  items: all.flatMap(({ items }) => items),
  isPartial: all.some(({ isPartial }) => isPartial),
});

/** The open issues that are assigned to the account's person, and the others that they made. */
export const readMyIssues = Effect.map(
  Effect.all([issues("assigned", "assignee:@me"), issues("own", "author:@me -assignee:@me")], {
    concurrency: "unbounded",
  }),
  joined,
);

/** The open pull requests that the account's person has to do with. */
export const readMine = Effect.map(
  Effect.all([found("asked", "review-requested:@me"), own, found("other", "involves:@me -author:@me")], {
    concurrency: "unbounded",
  }),
  joined,
);
