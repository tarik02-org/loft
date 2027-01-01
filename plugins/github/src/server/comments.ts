import * as Issues from "@distilled.cloud/github/issues";
import * as Pulls from "@distilled.cloud/github/pulls";
import * as GitHubReactions from "@distilled.cloud/github/reactions";
import * as Users from "@distilled.cloud/github/users";
import type { Comments, Reactions } from "@loft/plugin-coding/contract/Adapters";
import { Feeling, ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { Reactors } from "@loft/plugin-coding/contract/Forge";
import { asSeen, upTo } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";

import { placeOf } from "./meant.ts";

type OfComment = Parameters<Comments["remove"]>[0];

/** `comment:12`, `code:12` or `review:12`, as `commentOf` calls them. */
const meantBy = ({ comment }: Pick<OfComment, "comment">) => {
  const [kind = "", id = ""] = comment.split(":");
  return { kind, id: Number(id) };
};
const refused = (detail: string) => new ForgeProblem({ reason: { _tag: "Refused" }, detail });

export const editComment = Effect.fn("GitHub.editComment")(function* (
  at: OfComment,
  { body, was }: Parameters<Comments["edit"]>[1],
) {
  const { kind, id } = meantBy(at);
  const place = placeOf(at);
  const review = { ...place, pull_number: at.number, review_id: id };
  const now =
    kind === "code"
      ? yield* Pulls.getReviewComment({ ...place, comment_id: id })
      : kind === "review"
        ? yield* Pulls.getReview(review)
        : yield* Issues.getComment({ ...place, comment_id: id });
  yield* asSeen({ body: was }, { title: "", body: now.body ?? "" });
  yield* kind === "code"
    ? Effect.asVoid(Pulls.updateReviewComment({ ...place, comment_id: id, body }))
    : kind === "review"
      ? Effect.asVoid(Pulls.updateReview({ ...review, body }))
      : Effect.asVoid(Issues.updateComment({ ...place, comment_id: id, body }));
});

export const removeComment = Effect.fn("GitHub.removeComment")(function* (at: OfComment) {
  const { kind, id } = meantBy(at);
  const of = { ...placeOf(at), comment_id: id };
  yield* kind === "code"
    ? Effect.asVoid(Pulls.deleteReviewComment(of))
    : kind === "comment"
      ? Effect.asVoid(Issues.deleteComment(of))
      : refused("GitHub deletes no review that was sent.");
});

const CONTENTS = {
  up: "+1",
  down: "-1",
  laugh: "laugh",
  hooray: "hooray",
  confused: "confused",
  heart: "heart",
  rocket: "rocket",
  eyes: "eyes",
} as const satisfies Record<Feeling, string>;

const listed = (at: OfComment, content?: string) => {
  const { kind, id } = meantBy(at);
  const of = { ...placeOf(at), comment_id: id, per_page: 100, ...(content === undefined ? {} : { content }) };
  return kind === "code"
    ? upTo(GitHubReactions.listForPullRequestReviewComment.items(of))
    : upTo(GitHubReactions.listForIssueComment.items(of));
};
const me = Effect.map(Users.getAuthenticated({}), ({ id }) => id);

export const readReactions = Effect.fn("GitHub.reactions")(function* (at: OfComment) {
  const [all, own] = yield* Effect.all([listed(at), me], { concurrency: 2 });
  return Feeling.literals.flatMap((feeling): ReadonlyArray<Reactors> => {
    const those = all.filter(({ content }) => content === CONTENTS[feeling]);
    return those.length === 0
      ? []
      : [
          {
            feeling,
            people: those.map(({ user }) => user?.login ?? "ghost"),
            isMine: those.some(({ user }) => user?.id === own),
          },
        ];
  });
});

export const setReaction = Effect.fn("GitHub.setReaction")(function* (
  at: OfComment,
  { feeling, isOn }: Parameters<Reactions["set"]>[1],
) {
  const { kind, id } = meantBy(at);
  const of = { ...placeOf(at), comment_id: id };
  const content = CONTENTS[feeling];
  if (isOn) {
    yield* kind === "code"
      ? Effect.asVoid(GitHubReactions.createForPullRequestReviewComment({ ...of, content }))
      : Effect.asVoid(GitHubReactions.createForIssueComment({ ...of, content }));
    return;
  }
  const [all, own] = yield* Effect.all([listed(at, content), me], { concurrency: 2 });
  const mine = all.find(({ user }) => user?.id === own);
  if (mine !== undefined) {
    yield* kind === "code"
      ? Effect.asVoid(GitHubReactions.deleteForPullRequestComment({ ...of, reaction_id: mine.id }))
      : Effect.asVoid(GitHubReactions.deleteForIssueComment({ ...of, reaction_id: mine.id }));
  }
});
