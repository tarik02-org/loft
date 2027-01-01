import { Query } from "@distilled.cloud/core/query";
import { GitHub } from "@distilled.cloud/github/GraphQL";
import * as Git from "@distilled.cloud/github/git";
import * as Pulls from "@distilled.cloud/github/pulls";
import type { ItemAt, RepositoryAt } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { HeadBranch, UpdateWay } from "@loft/plugin-coding/contract/Forge";
import { asSeen } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { placeOf } from "./meant.ts";

// The REST API can only merge the base into a branch, and knows no way to revert.
const rebase = Query.fn((input: { readonly pullRequestId: string; readonly expectedHeadOid: string }) =>
  GitHub.updatePullRequestBranch({ input: { ...input, updateMethod: "REBASE" } }).pipe(
    Query.map((done) => done.clientMutationId),
  ),
);
const revertOne = Query.fn((pullRequestId: string) =>
  GitHub.revertPullRequest({ input: { pullRequestId } }).pipe(
    Query.map((done) => ({ number: done.revertPullRequest.number, url: done.revertPullRequest.url })),
  ),
);

/** Its last commit, if that is the one that was seen. */
const seenAt = Effect.fnUntraced(function* (at: ItemAt, commit: string) {
  const read = yield* Pulls.get({ ...placeOf(at), pull_number: at.number });
  yield* asSeen({ commit }, { title: read.title, body: read.body ?? "", commit: read.head.sha });
  return read;
});

export const updateBranch = Effect.fn("GitHub.updateBranch")(function* (
  at: ItemAt,
  { way, commit }: { readonly way: UpdateWay; readonly commit: string },
) {
  const { node_id: pullRequestId } = yield* seenAt(at, commit);
  yield* way === "rebase"
    ? Effect.asVoid(rebase({ pullRequestId, expectedHeadOid: commit }))
    : Effect.asVoid(Pulls.updateBranch({ ...placeOf(at), pull_number: at.number, expected_head_sha: commit }));
  // GitHub does it only after it has answered, so who looks at once would find what was there before.
  yield* Pulls.get({ ...placeOf(at), pull_number: at.number }).pipe(
    Effect.repeat({ schedule: Schedule.spaced("1 second"), times: 5, until: ({ head }) => head.sha !== commit }),
  );
});

export const headBranch = (at: RepositoryAt, name: string) =>
  Git.getRef({ ...placeOf(at), ref: `heads/${name}` }).pipe(
    Effect.map(({ object }): HeadBranch => ({ commit: object.sha })),
    Effect.catchTag("NotFound", () => Effect.succeed<HeadBranch>({ commit: null })),
  );

interface Branch {
  readonly name: string;
  readonly commit: string;
}

export const deleteBranch = Effect.fn("GitHub.deleteBranch")(function* (at: RepositoryAt, { name, commit }: Branch) {
  const { commit: now } = yield* headBranch(at, name);
  if (now === null) {
    return;
  }
  if (now !== commit) {
    return yield* new ForgeProblem({
      reason: { _tag: "Changed" },
      detail: "The branch has commits that are not in this pull request.",
    });
  }
  yield* Git.deleteRef({ ...placeOf(at), ref: `heads/${name}` });
});

export const restoreBranch = (at: RepositoryAt, { name, commit }: Branch) =>
  Effect.asVoid(Git.createRef({ ...placeOf(at), ref: `refs/heads/${name}`, sha: commit }));

export const revert = Effect.fn("GitHub.revert")(function* (at: ItemAt) {
  const { node_id: id } = yield* Pulls.get({ ...placeOf(at), pull_number: at.number });
  const made = yield* revertOne(id);
  return made === null || made.number === null || made.url === null
    ? yield* new ForgeProblem({ reason: { _tag: "Unavailable" }, detail: "GitHub did not say what became of it" })
    : { number: made.number, url: made.url };
});
