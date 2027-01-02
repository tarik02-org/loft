import type * as Checks from "@distilled.cloud/github/checks";
import * as Issues from "@distilled.cloud/github/issues";
import * as Pulls from "@distilled.cloud/github/pulls";
import * as Repos from "@distilled.cloud/github/repos";
import { shownAs } from "@loft/domain/mimeType";
import type { ItemAt } from "@loft/plugin-coding/contract/Adapters";
import { isOver } from "@loft/plugin-coding/contract/Forge";
import type { Check, CheckState, Entry, Reviewed } from "@loft/plugin-coding/contract/Forge";
import { placeIn } from "@loft/plugin-coding/contract/placeWords";
import { inOrder, saidOf, upTo } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";

import { readChecks, runOf } from "./checks.ts";
import { authorOf, commentOf, itemOf, personOf, placeOf, time } from "./meant.ts";
import { readStack } from "./stacks.ts";
import type { makeReplaced } from "./replaced.ts";
import type { makeThreads, Thread } from "./threads.ts";
import type { Ways } from "./ways.ts";

const CONCLUSIONS: Readonly<Record<Checks.CheckRunConclusion, CheckState>> = {
  success: "success",
  failure: "failure",
  timed_out: "failure",
  neutral: "neutral",
  cancelled: "cancelled",
  skipped: "skipped",
  stale: "neutral",
  action_required: "waiting",
};
/** How something of Actions is, a check, a job or a run: they have the same words for it. */
export const stateOf = (status: string | null, conclusion: string | null): CheckState =>
  conclusion === null
    ? status === "waiting"
      ? "waiting"
      : "pending"
    : (Object.entries(CONCLUSIONS).find(([name]) => name === conclusion)?.[1] ?? "failure");
const STATUSES: Readonly<Record<string, CheckState>> = { success: "success", failure: "failure", error: "failure" };

export const checkOf = (check: Checks.CheckRun): Check => {
  const run = runOf(check);
  return {
    id: String(check.id),
    name: check.name,
    state: stateOf(check.status, check.conclusion),
    description: check.output.title,
    url: check.html_url ?? check.details_url,
    took:
      check.started_at === null || check.completed_at === null
        ? null
        : time(check.completed_at) - time(check.started_at),
    canRunAgain: check.completed_at !== null,
    // One of a job has its number, and the job its output. Actions also make checks that are of no job.
    hasLog: run !== undefined && check.completed_at !== null,
    ...(run === undefined ? {} : { run }),
  };
};

const VERDICTS = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changesRequested",
  DISMISSED: "dismissed",
  COMMENTED: "commented",
} as const;
const verdictOf = (state: string) => Object.entries(VERDICTS).find(([name]) => name === state)?.[1];

const reviewEntry = (review: Pulls.PullRequestReview): ReadonlyArray<Entry> => {
  const verdict = verdictOf(review.state);
  // One with comments on the code alone says nothing itself, and one that is pending was not sent.
  return verdict === undefined || (verdict === "commented" && review.body === "")
    ? []
    : [
        {
          _tag: "Reviewed",
          verdict,
          comment: {
            id: `review:${review.id}`,
            author: authorOf(review.user),
            body: review.body,
            at: time(review.submitted_at ?? ""),
            url: review.html_url,
            stays: "there",
          },
        },
      ];
};

/** What reviewers said last counts. */
const reviewedOf = (reviews: ReadonlyArray<Pulls.PullRequestReview>, isAsked: boolean): Reviewed | null => {
  const last = new Map<string, string>();
  for (const { user, state } of reviews) {
    if (state !== "COMMENTED" && state !== "PENDING") {
      last.set(user?.login ?? "", state);
    }
  }
  const verdicts = new Set(last.values());
  return verdicts.has("CHANGES_REQUESTED")
    ? "changesRequested"
    : verdicts.has("APPROVED")
      ? "approved"
      : isAsked
        ? "required"
        : null;
};

const placeOfFirst = ({ subject_type: subject, path, body }: Pulls.PullRequestReviewComment) =>
  subject === "file" && shownAs(path) === "picture" ? placeIn(body) : undefined;

const discussionOf = (
  first: Pulls.PullRequestReviewComment,
  answers: ReadonlyArray<Pulls.PullRequestReviewComment>,
  { thread, isReplaced }: { readonly thread: Thread | undefined; readonly isReplaced: boolean },
): Entry => {
  const { side, diff_hunk: hunk, subject_type: subject } = first;
  const line = first.line ?? null;
  const place = placeOfFirst(first);
  const about =
    subject === "file"
      ? { line: null, isOnFile: true as const, isOutdated: isReplaced, ...(place === undefined ? {} : { place }) }
      : { line: thread?.line ?? line, hunk, isOutdated: thread?.isOutdated ?? line === null };

  return {
    _tag: "Discussion",
    id: String(first.id),
    path: first.path,
    side: place?.side ?? (side === "LEFT" ? "old" : "new"),
    ...about,
    isResolved: thread?.isResolved ?? false,
    comments: [first, ...answers].map((comment) => commentOf("code", comment)),
  };
};

const discussionsOf = (
  comments: ReadonlyArray<Pulls.PullRequestReviewComment>,
  threads: ReadonlyArray<Thread>,
  replaced: ReadonlySet<number>,
): ReadonlyArray<Entry> => {
  // Those that answer none begin one.
  const byFirst = Map.groupBy(comments, ({ in_reply_to_id: first }) => first);
  const threadOf = new Map(threads.map((thread) => [thread.first, thread]));
  return (byFirst.get(undefined) ?? []).map((first) =>
    discussionOf(first, byFirst.get(first.id) ?? [], {
      thread: threadOf.get(first.id),
      isReplaced: replaced.has(first.id),
    }),
  );
};

/** All of a pull request, which GitHub has in many answers. */
export const readPull = Effect.fn("GitHub.pull")(function* (
  at: ItemAt,
  isLook: boolean,
  threadsOf: ReturnType<typeof makeThreads>["read"],
  waysOf: Ways,
  replacedOf: ReturnType<typeof makeReplaced>,
) {
  const place = placeOf(at);
  const { number } = at;
  const of = { ...place, pull_number: number };
  const read = yield* Pulls.get(of);
  const ref = read.head.sha;
  const [runs, status, comments, reviews, onCode, { stack, ways }] = yield* Effect.all(
    [
      readChecks(place, ref),
      upTo(Repos.getCombinedStatusForRef.items({ ...place, ref, per_page: 100 })),
      upTo(Issues.listComments.items({ ...place, issue_number: number, per_page: 100 })),
      upTo(Pulls.listReviews.items({ ...of, per_page: 100 })),
      upTo(Pulls.listReviewComments.items({ ...of, per_page: 100 })),
      Effect.flatMap(readStack(at, read, isLook), (found) =>
        // All of a stack is merged into the branch below it.
        Effect.map(waysOf(at, found?.base ?? read.base.ref, isLook), (allowed) => ({ stack: found, ways: allowed })),
      ),
    ],
    { concurrency: "unbounded" },
  );
  // Without such comments there are no threads.
  const threads =
    onCode.length === 0
      ? []
      : yield* threadsOf(at, {
          mark: [ref, read.updated_at, ...onCode.map(({ id, updated_at: changed }) => `${id} ${changed}`)].join("\n"),
          isLook,
        });
  // A look tells nothing of that.
  const inPictures = isLook
    ? []
    : onCode.filter((one) => one.in_reply_to_id === undefined && placeOfFirst(one)?.side === "new");
  const replaced = yield* replacedOf(at, ref, inPictures);
  const { stack: _place, ...item } = itemOf(read);
  // The client does not know that the repository of a fork may be gone, nor that older servers say nothing of the latter.
  const { head, auto_merge: waits } = read as {
    readonly head: { readonly repo: { readonly full_name: string } | null };
    readonly auto_merge?: typeof read.auto_merge | null;
  };
  const isBehind = read.mergeable_state === "behind" && !isOver(item.state);
  const reviewers = read.requested_reviewers ?? [];
  return {
    ...item,
    body: read.body ?? "",
    commit: ref,
    commits: read.commits,
    files: read.changed_files,
    added: read.additions,
    removed: read.deletions,
    reviewed: reviewedOf(reviews, reviewers.length + (read.requested_teams ?? []).length > 0),
    reviewers: reviewers.map(personOf),
    assignees: (read.assignees ?? []).map(personOf),
    merging:
      isOver(item.state) || read.mergeable === null
        ? ("unknown" as const)
        : !read.mergeable
          ? ("conflicts" as const)
          : read.mergeable_state === "blocked" || isBehind
            ? ("blocked" as const)
            : ("possible" as const),
    ...ways,
    ...(stack === undefined ? {} : { stack }),
    isFromFork: head.repo?.full_name !== read.base.repo.full_name,
    isBehind,
    ...(waits === null || waits === undefined ? {} : { mergesBy: waits.merge_method }),
    checks: [
      ...runs.map(checkOf),
      ...status.map(({ context, state, description, target_url: url }) => ({
        id: context,
        name: context,
        state: STATUSES[state] ?? "pending",
        description,
        url,
        took: null,
        hasLog: false,
      })),
    ],
    entries: inOrder([
      ...saidOf(comments.map((comment) => commentOf("comment", comment))),
      ...reviews.flatMap(reviewEntry),
      ...discussionsOf(onCode, threads, replaced),
    ]),
  };
});
