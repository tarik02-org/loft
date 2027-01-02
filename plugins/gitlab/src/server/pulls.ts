import * as Jobs from "@distilled.cloud/gitlab/ci_jobs";
import * as Commits from "@distilled.cloud/gitlab/commits";
import * as Discussions from "@distilled.cloud/gitlab/discussions";
import * as MergeRequests from "@distilled.cloud/gitlab/merge_requests";
import * as Approvals from "@distilled.cloud/gitlab/merge_request_approvals";
import * as Pipelines from "@distilled.cloud/gitlab/pipelines";
import * as Projects from "@distilled.cloud/gitlab/projects";
import * as Repositories from "@distilled.cloud/gitlab/repositories";
import type {
  CommitAt,
  ForgeAdapter,
  ItemAt,
  PullChange,
  RepositoryAt,
  UnplacedMine,
} from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem, hasFailed, personNamed, splitMessage } from "@loft/plugin-coding/contract/Forge";
import type { AsSeen, CodePlace, CommitRange, Entry, MyPull } from "@loft/plugin-coding/contract/Forge";
import { LISTED, MOST, asSeen, inOrder, upTo } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import {
  authorOf,
  changeOf,
  commentOf,
  entriesOf,
  fileOf,
  idsWith,
  mergingOf,
  mustHave,
  personOf,
  pullOf,
  seenOf,
  titled,
} from "./mapping.ts";
import { checkOf, jobsOf, time } from "./pipelines.ts";
import type { JobsOnce } from "./pipelines.ts";
import { discuss } from "./review.ts";

/** What makes a merge request a draft, at the beginning of its title. */
const DRAFT = /^(?:\s*(?:\[draft\]|\(draft\)|draft:))+\s*/i;

type CodeAdapter = NonNullable<ForgeAdapter["code"]>;

export const readPull = Effect.fn("GitLab.pull")(function* (item: ItemAt, jobsOnce: JobsOnce) {
  const { repository: id, number } = item;
  const of = { id, merge_request_iid: number };
  const read = yield* MergeRequests.getProjectMergeRequest(of);
  const pipeline = read.head_pipeline;

  const [discussions, approvals, jobs] = yield* Effect.all(
    [
      upTo(Discussions.getProjectMergeRequestDiscussions.items({ id, noteable_id: number, per_page: 100 })),
      Approvals.getProjectMergeRequestApprovals(of),
      pipeline?.id === undefined
        ? Effect.succeed([])
        : // That of a fork runs there.
          jobsOnce({
            address: item.address,
            token: item.token,
            project: String(pipeline.project_id ?? id),
            id: pipeline.id,
            status: pipeline.status,
            updatedAt: pipeline.updated_at,
          }),
    ],
    { concurrency: "unbounded" },
  );

  const pull = pullOf(read);
  const commit = read.sha ?? "";
  const checks = jobs.map(checkOf);
  const approvedBy = approvals.approved_by ?? [];

  return {
    ...pull,
    body: read.description ?? "",
    commit,
    commits: null,
    files: Number.parseInt(read.changes_count ?? "0", 10),
    added: null,
    removed: null,
    reviewed:
      (approvals.approvals_left ?? 0) > 0
        ? ("required" as const)
        : approvedBy.length > 0
          ? ("approved" as const)
          : null,
    reviewers: (read.reviewers ?? []).map(personOf),
    assignees: (read.assignees ?? []).map(personOf),
    merging: mergingOf(read, pull.state),
    isFromFork: read.source_project_id !== read.target_project_id,
    isBehind: read.detailed_merge_status === "need_rebase",
    ...(read.merge_when_pipeline_succeeds === true
      ? { mergesBy: read.squash === true ? ("squash" as const) : ("merge" as const) }
      : {}),
    // The first one is taken where nobody says how, so it is what the settings of the project come to.
    methods: read.squash_on_merge === true ? (["squash", "merge"] as const) : (["merge", "squash"] as const),
    checks: [
      ...checks,
      // It can fail without a job that did: in one that it started, or as its settings are wrong.
      ...(pipeline?.status === "failed" && !checks.some(hasFailed)
        ? [
            {
              id: `pipeline:${pipeline.id}`,
              name: "Pipeline",
              state: "failure" as const,
              description: null,
              url: pipeline.web_url ?? null,
              took: null,
              hasLog: false,
              ...(pipeline.id === undefined ? {} : { run: pipeline.id }),
            },
          ]
        : []),
    ],
    entries: inOrder([
      ...discussions.flatMap((discussion) => entriesOf(discussion, { page: pull.url, commit })),
      ...approvedBy.map(({ user, approved_at: at }): Entry => ({
        _tag: "Reviewed",
        verdict: "approved",
        comment: {
          id: `approval:${user?.username}`,
          author: authorOf(user),
          body: "",
          at: time(at ?? read.updated_at),
          url: null,
          stays: "asItIs",
        },
      })),
    ]),
  };
});

/** Runs a job again, or all that failed. */
export const rerun = Effect.fn("GitLab.rerun")(function* (
  { repository: id, number }: ItemAt,
  check: string | undefined,
  was?: AsSeen,
) {
  const read = yield* MergeRequests.getProjectMergeRequest({ id, merge_request_iid: number });
  yield* asSeen(was, seenOf(read));

  const { head_pipeline: pipeline } = read;
  const project = String(pipeline?.project_id ?? id);
  const jobs = pipeline?.id === undefined ? [] : (yield* jobsOf(project, pipeline.id)).map(checkOf);
  const wanted = jobs.filter((job) => (check === undefined ? hasFailed(job) : job.id === check));

  if (pipeline?.id === undefined || (wanted.length === 0 && (check !== undefined || pipeline.status !== "failed"))) {
    return yield* new ForgeProblem({
      reason: { _tag: "Refused" },
      detail: check === undefined ? "No check of its last commit has failed." : "Its last commit has no such check.",
    });
  }

  yield* check === undefined
    ? Pipelines.createProjectPipelineRetry({ id: project, pipeline_id: pipeline.id })
    : Jobs.createProjectJobRetry({ id: project, job_id: Number(check) });

  // It can have failed without a job that did.
  return wanted.length === 0 ? ["Pipeline"] : wanted.map(({ name }) => name);
});

/** Open ones wherever they are, the last changed first. */
const listed = (why: MyPull["why"], wanted: Pick<MergeRequests.GetMergeRequestsRequest, "scope" | "reviewer_id">) =>
  upTo(
    MergeRequests.getMergeRequests.items({
      ...wanted,
      state: "opened",
      order_by: "updated_at",
      sort: "desc",
      per_page: LISTED,
    }),
    LISTED,
  ).pipe(
    Effect.map((all) =>
      all.map((read): UnplacedMine => {
        const { number, url, title, author, labels, updatedAt, state, head } = pullOf(read);

        return {
          number,
          url,
          title,
          author: why === "own" ? null : author,
          updatedAt,
          state,
          head,
          repository: (read.references?.full ?? "").replace(/!\d+$/, ""),
          why,
          labels,
          merging: mergingOf(read, state),
        };
      }),
    ),
  );

export const readMine = Effect.fnUntraced(function* (id: number | undefined) {
  const all = yield* Effect.all(
    [
      ...(id === undefined ? [] : [listed("asked", { scope: "all", reviewer_id: id })]),
      listed("own", { scope: "created_by_me" }),
      listed("other", { scope: "assigned_to_me" }),
    ],
    { concurrency: "unbounded" },
  );

  return { items: all.flat(), isPartial: false };
});

export const listPulls = (
  at: RepositoryAt,
  { state, head, text, isMine = false }: Parameters<CodeAdapter["pulls"]>[1],
  reviewerId?: number,
) =>
  MergeRequests.getProjectMergeRequests
    .items({
      id: at.repository,
      // Those that are merged are not among the closed ones for GitLab.
      ...(state === "open" ? { state: "opened" } : { state: "all" }),
      order_by: "updated_at",
      sort: "desc",
      per_page: state === "open" ? LISTED : 100,
      ...(head === undefined ? {} : { source_branch: head }),
      ...(text === undefined ? {} : { search: text }),
      ...(isMine ? { scope: "created_by_me" } : {}),
      ...(reviewerId === undefined ? {} : { reviewer_id: reviewerId }),
    })
    .pipe(
      Stream.take(MOST),
      // A fork may have a branch of the same name.
      Stream.filter((read) => head === undefined || read.source_project_id === read.target_project_id),
      Stream.map(pullOf),
      Stream.filter((pull) => (pull.state === "open" || pull.state === "draft") === (state === "open")),
      Stream.take(LISTED),
      Stream.runCollect,
    );

export const readFiles = (at: ItemAt) => {
  const of = { id: at.repository, merge_request_iid: at.number };

  return Effect.all(
    [
      upTo(MergeRequests.getProjectMergeRequestDiffs.items({ ...of, per_page: 100 })),
      // Only this says between which commits they are.
      MergeRequests.getProjectMergeRequest(of),
    ],
    { concurrency: 2 },
  ).pipe(
    Effect.map(([files, { diff_refs: refs }]) =>
      files.map((file) => fileOf(file, { before: refs?.base_sha ?? undefined, now: refs?.head_sha ?? undefined })),
    ),
  );
};

export const readPushes = Effect.fn("GitLab.pushes")(function* ({ repository: id, number }: ItemAt) {
  const versions = yield* Stream.runCollect(
    MergeRequests.getProjectMergeRequestVersions.items({ id, merge_request_iid: number, per_page: 100 }),
  );

  return versions.toReversed().flatMap((version, index, all) => {
    const before = index === 0 ? version.base_commit_sha : all[index - 1]?.head_commit_sha;
    const after = version.head_commit_sha;
    if (!before || !after || before === after) {
      return [];
    }

    return [{ before, after, at: time(version.created_at), title: `Version ${index + 1}` }];
  });
});

export const compare = Effect.fn("GitLab.compare")(function* (
  { repository: id }: ItemAt,
  { before, after }: CommitRange,
) {
  const { diffs = [], compare_timeout: timedOut } = yield* Repositories.getProjectRepositoryCompare({
    id,
    from: before,
    to: after,
    straight: true,
  });

  return {
    files: diffs.slice(0, MOST).map((diff) => fileOf(diff, { before, now: after })),
    isCut: timedOut === true || diffs.length > MOST,
  };
});

export const readCommit = (at: CommitAt) => {
  const of = { id: at.repository, sha: at.commit };

  return Effect.all(
    [
      Commits.getProjectRepositoryCommit({ ...of, stats: true }),
      // One more, to know whether there are more.
      upTo(Commits.getProjectRepositoryCommitDiff.items({ ...of, per_page: 100 }), MOST + 1),
    ],
    { concurrency: 2 },
  ).pipe(
    Effect.map(([read, files]) => ({
      id: read.id ?? at.commit,
      url: read.web_url ?? "",
      ...splitMessage(read.message ?? read.title ?? ""),
      // It says no account of theirs.
      author: personNamed(read.author_name),
      at: time(read.committed_date ?? read.created_at),
      added: read.stats?.additions ?? null,
      removed: read.stats?.deletions ?? null,
      files: files
        .slice(0, MOST)
        .map((file) => fileOf(file, { before: read.parent_ids?.[0], now: read.id ?? undefined })),
      isCut: files.length > MOST,
    })),
  );
};

export const openPull = Effect.fnUntraced(function* (
  at: RepositoryAt,
  { title, body, head, base, isDraft }: Parameters<CodeAdapter["openPull"]>[1],
) {
  const id = at.repository;
  const into = base ?? (yield* Projects.getProject({ id })).default_branch ?? "main";
  const made = yield* MergeRequests.createProjectMergeRequest({
    id,
    title: isDraft ? `Draft: ${title}` : title,
    description: body,
    source_branch: head,
    target_branch: into,
  });
  const { number, url } = titled(made);

  return { number, url };
});

export const discussOnPull = Effect.fnUntraced(function* (
  at: ItemAt,
  said: { readonly body: string; readonly code: CodePlace },
) {
  const pull = yield* MergeRequests.getProjectMergeRequest({ id: at.repository, merge_request_iid: at.number });
  const note = yield* discuss(at, pull, said);

  return note === undefined
    ? yield* new ForgeProblem({
        reason: { _tag: "Unavailable" },
        detail: "GitLab did not say what became of the comment",
      })
    : commentOf(note, titled(pull).url);
});

export const updatePull = Effect.fn("GitLab.updatePull")(function* (
  { repository: id, number }: ItemAt,
  { was, title, base, isDraft, assignees, reviewers, ...change }: PullChange,
) {
  const of = { id, merge_request_iid: number };
  const read = yield* MergeRequests.getProjectMergeRequest(of);
  yield* asSeen(was, seenOf(read));

  const { title: called = "" } = read;
  const wasDraft = read.draft ?? DRAFT.test(called);
  // Whether it is a draft is a part of the title, so another title would make it ready.
  const willBeDraft = isDraft ?? (wasDraft || DRAFT.test(title ?? ""));
  const plain = (title ?? called).replace(DRAFT, "");

  const now = yield* MergeRequests.putProjectMergeRequest({
    ...of,
    ...changeOf(change),
    ...(title === undefined && willBeDraft === wasDraft ? {} : { title: willBeDraft ? `Draft: ${plain}` : plain }),
    ...(base === undefined ? {} : { target_branch: base }),
    ...(assignees === undefined ? {} : { assignee_ids: yield* idsWith(read.assignees ?? [], assignees) }),
    ...(reviewers === undefined ? {} : { reviewer_ids: yield* idsWith(read.reviewers ?? [], reviewers) }),
  });

  yield* mustHave(reviewers, now.reviewers, "reviewer");
  yield* mustHave(assignees, now.assignees, "assignee");

  return {
    ...pullOf(now),
    reviewers: (now.reviewers ?? []).map(personOf),
    assignees: (now.assignees ?? []).map(personOf),
  };
});
