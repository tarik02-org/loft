import { Query } from "@distilled.cloud/core/query";
import { GitHub } from "@distilled.cloud/github/GraphQL";
import * as Pulls from "@distilled.cloud/github/pulls";
import type { ItemAt, Review, ReviewDone } from "@loft/plugin-coding/contract/Adapters";
import type { CodeLines, CodePlace, Verdict } from "@loft/plugin-coding/contract/Forge";
import { withPlace } from "@loft/plugin-coding/contract/placeWords";
import { upTo } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";

import { placeOf } from "./meant.ts";

const SIDES = { old: "LEFT", new: "RIGHT" } as const;
/** Lines as GitHub has them: of several, the last one is where the comment is. */
const linesAt = ({ path, first, last }: CodeLines) => ({
  path,
  line: last.number,
  side: SIDES[last.side],
  ...(first.side === last.side && first.number === last.number
    ? {}
    : { start_line: first.number, start_side: SIDES[first.side] }),
});

/** GitHub has no places in pictures: one is a comment on the file, with words that say where. */
const bodyOf = (code: CodePlace, body: string) => (code._tag === "Place" ? withPlace(code.place, body) : body);

/** A comment as GitHub has it. */
export const saidOn = (code: CodePlace, body: string) => ({
  body: bodyOf(code, body),
  ...(code._tag === "Lines" ? linesAt(code) : { path: code.path, subject_type: "file" as const }),
});

const commentOnFile = Query.fn((input: { readonly review: string; readonly path: string; readonly body: string }) =>
  GitHub.addPullRequestReviewThread({
    input: { pullRequestReviewId: input.review, path: input.path, body: input.body, subjectType: "FILE" },
  }).pipe(Query.map((done) => done.clientMutationId)),
);

const EVENTS: Readonly<Record<Verdict, Pulls.CreateReviewRequestEvent>> = {
  approve: "APPROVE",
  requestChanges: "REQUEST_CHANGES",
  comment: "COMMENT",
};

/**
 * All at once: GitHub takes a review with its comments, or nothing of it. It takes none on files with it, so a review that
 * has some waits there, where only its author sees it, until it has all of them.
 */
export const review = Effect.fn("GitHub.review")(function* (
  at: ItemAt,
  { verdict, body, commit, comments }: Review,
): Effect.fn.Return<
  ReviewDone,
  Effect.Error<ReturnType<typeof Pulls.createReview> | ReturnType<typeof commentOnFile>>,
  Effect.Services<ReturnType<typeof Pulls.createReview> | ReturnType<typeof commentOnFile>>
> {
  const of = { ...placeOf(at), pull_number: at.number };
  const event = EVENTS[verdict];
  const said = body === "" ? {} : { body };
  const onLines = comments.flatMap(({ body: words, code }) =>
    code._tag === "Lines" ? [{ body: words, ...linesAt(code) }] : [],
  );
  const onFiles = comments.flatMap(({ body: words, code }) =>
    code._tag === "Lines" ? [] : [{ body: bodyOf(code, words), path: code.path }],
  );
  const begin = { ...of, commit_id: commit, comments: onLines };
  const made =
    onFiles.length === 0
      ? yield* Pulls.createReview({ ...begin, event, ...said })
      : yield* Effect.flatMap(Pulls.createReview(begin), ({ id: review_id, node_id: waiting }) =>
          Effect.forEach(onFiles, (one) => commentOnFile({ review: waiting, ...one }), { discard: true }).pipe(
            Effect.andThen(Pulls.submitReview({ ...of, review_id, event, ...said })),
            // GitHub has only one that waits, and would refuse the next review.
            Effect.onError(() =>
              Pulls.deletePendingReview({ ...of, review_id }).pipe(
                Effect.ignore({
                  log: "Warn",
                  message: `The review ${review_id} still waits at GitHub, without being sent`,
                }),
              ),
            ),
          ),
        );
  const onCode =
    comments.length === 0
      ? []
      : yield* upTo(Pulls.listCommentsForReview.items({ ...of, review_id: made.id, per_page: 100 }));
  return { url: made.html_url, ids: [`review:${made.id}`, ...onCode.map(({ id }) => `code:${id}`)] };
});
