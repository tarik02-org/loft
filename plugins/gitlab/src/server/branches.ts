import * as Branches from "@distilled.cloud/gitlab/branches";
import * as Commits from "@distilled.cloud/gitlab/commits";
import * as MergeRequests from "@distilled.cloud/gitlab/merge_requests";
import type { ItemAt, RepositoryAt } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem, shortCommit } from "@loft/plugin-coding/contract/Forge";
import type { HeadBranch } from "@loft/plugin-coding/contract/Forge";
import { asSeen } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

export const headBranch = (
  { repository: id }: RepositoryAt,
  branch: string,
): Effect.Effect<
  HeadBranch,
  Effect.Error<ReturnType<typeof Branches.getProjectRepositoryBranch>>,
  Effect.Services<ReturnType<typeof Branches.getProjectRepositoryBranch>>
> =>
  Branches.getProjectRepositoryBranch({ id, branch }).pipe(
    Effect.map(({ commit }): HeadBranch => ({ commit: commit?.id ?? null })),
    Effect.catchTag("NotFound", () => Effect.succeed<HeadBranch>({ commit: null })),
  );

/** GitLab does it after it has answered, and says only then what has kept it from it. */
export const rebase = Effect.fn("GitLab.rebase")(function* ({ repository: id, number }: ItemAt, commit: string) {
  const of = { id, merge_request_iid: number };
  const read = yield* MergeRequests.getProjectMergeRequest(of);
  yield* asSeen({ commit }, { title: "", body: "", commit: read.sha ?? "" });
  yield* MergeRequests.putProjectMergeRequestRebase(of);
  const { merge_error: problem } = yield* MergeRequests.getProjectMergeRequest({
    ...of,
    include_rebase_in_progress: true,
  }).pipe(
    Effect.repeat({ schedule: Schedule.spaced("1 second"), times: 5, until: (now) => now.rebase_in_progress !== true }),
  );
  if ((problem ?? "") !== "" && problem !== read.merge_error) {
    return yield* new ForgeProblem({ reason: { _tag: "Refused" }, detail: problem ?? "" });
  }
  return undefined;
});

interface Branch {
  readonly name: string;
  readonly commit: string;
}

export const deleteBranch = Effect.fn("GitLab.deleteBranch")(function* (at: RepositoryAt, { name, commit }: Branch) {
  const { commit: now } = yield* headBranch(at, name);
  if (now === null) {
    return;
  }
  if (now !== commit) {
    return yield* new ForgeProblem({
      reason: { _tag: "Changed" },
      detail: "The branch has commits that are not in this merge request.",
    });
  }
  yield* Branches.deleteProjectRepositoryBranch({ id: at.repository, branch: name });
});

export const restoreBranch = ({ repository: id }: RepositoryAt, { name, commit }: Branch) =>
  Effect.asVoid(Branches.createProjectRepositoryBranch({ id, branch: name, ref: commit }));

/** GitLab reverts a commit on a branch, so that is made first. It goes again if that does not work. */
export const revert = Effect.fn("GitLab.revert")(function* ({ repository: id, number }: ItemAt) {
  const read = yield* MergeRequests.getProjectMergeRequest({ id, merge_request_iid: number });
  const sha = read.merge_commit_sha ?? read.squash_commit_sha ?? undefined;
  const target = read.target_branch ?? "";
  if (sha === undefined) {
    return yield* new ForgeProblem({
      reason: { _tag: "Refused" },
      detail: "It was merged without a commit of its own, so GitLab can't revert it as one.",
    });
  }
  const branch = `revert-${shortCommit(sha)}`;
  yield* Branches.createProjectRepositoryBranch({ id, branch, ref: target });
  const title = `Revert "${read.title ?? ""}"`;
  return yield* Commits.createProjectRepositoryCommitRevert({ id, sha, branch }).pipe(
    Effect.andThen(
      MergeRequests.createProjectMergeRequest({
        id,
        title,
        description: `This reverts merge request !${number}.`,
        source_branch: branch,
        target_branch: target,
      }),
    ),
    Effect.map((made) => ({ number: made.iid ?? 0, url: made.web_url ?? "" })),
    Effect.tapError(() => Effect.ignore(Branches.deleteProjectRepositoryBranch({ id, branch }))),
  );
});
