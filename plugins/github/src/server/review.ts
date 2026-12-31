import * as Pulls from "@distilled.cloud/github/pulls";
import type { ItemAt, Review, ReviewDone } from "@loft/plugin-coding/contract/Adapters";
import type { CodePlace, Verdict } from "@loft/plugin-coding/contract/Forge";
import { upTo } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";

import { placeOf } from "./meant.ts";

const SIDES = { old: "LEFT", new: "RIGHT" } as const;
/** Lines as GitHub has them: of several, the last one is where the comment is. */
export const linesAt = ({ path, first, last }: Pick<CodePlace, "path" | "first" | "last">) => ({
  path,
  line: last.number,
  side: SIDES[last.side],
  ...(first.side === last.side && first.number === last.number
    ? {}
    : { start_line: first.number, start_side: SIDES[first.side] }),
});

const EVENTS: Readonly<Record<Verdict, Pulls.CreateReviewRequestEvent>> = {
  approve: "APPROVE",
  requestChanges: "REQUEST_CHANGES",
  comment: "COMMENT",
};

/** All at once: GitHub takes a review with its comments, or nothing of it. */
export const review = Effect.fn("GitHub.review")(function* (
  at: ItemAt,
  { verdict, body, commit, comments }: Review,
): Effect.fn.Return<ReviewDone, Effect.Error<ReturnType<typeof Pulls.createReview>>, Pulls.GithubOpContext> {
  const of = { ...placeOf(at), pull_number: at.number };
  const made = yield* Pulls.createReview({
    ...of,
    commit_id: commit,
    event: EVENTS[verdict],
    ...(body === "" ? {} : { body }),
    comments: comments.map((one) => ({ body: one.body, ...linesAt(one.code) })),
  });
  const onCode =
    comments.length === 0
      ? []
      : yield* upTo(Pulls.listCommentsForReview.items({ ...of, review_id: made.id, per_page: 100 }));
  return { url: made.html_url, ids: [`review:${made.id}`, ...onCode.map(({ id }) => `code:${id}`)] };
});
