import * as Actions from "@distilled.cloud/github/actions";
import * as Repos from "@distilled.cloud/github/repos";
import type {
  BranchStanding,
  ForkPlace,
  MadeRepository,
  NewRelease,
  NewRepository,
  NewRun,
  Release,
  RepositoryAt,
  RunOf,
  RunsOf,
} from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { Check } from "@loft/plugin-coding/contract/Forge";
import { LISTED, OWN, upTo } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { placeOf, time } from "./meant.ts";
import { stateOf } from "./pull.ts";

// Repositories as a whole: making them, their releases and their workflows.

const refused = (detail: string) => new ForgeProblem({ reason: { _tag: "Refused" }, detail });

/** The client says nothing of what a fork is answered with. */
const Made = Schema.Struct({
  full_name: Schema.String,
  html_url: Schema.String,
  clone_url: Schema.String,
  private: Schema.Boolean,
});
const decodeMade = Schema.decodeUnknownEffect(Made);
const decodeStarted = Schema.decodeUnknownEffect(
  Schema.Struct({ workflow_run_id: Schema.Int, html_url: Schema.String }),
);
const madeOf = ({ full_name: repository, html_url: url, clone_url: clone, private: isPrivate }: typeof Made.Type) =>
  ({ repository, url, clone, isPublic: !isPrivate }) satisfies MadeRepository;

const releaseOf = (release: Repos.Release): Release => ({
  tag: release.tag_name,
  title: release.name ?? release.tag_name,
  url: release.html_url,
  notes: release.body ?? "",
  isDraft: release.draft,
  isPrerelease: release.prerelease,
  at: release.published_at === null ? null : time(release.published_at),
  files: release.assets.map(({ name }) => name),
});

const jobOf = (job: Actions.Job): Check => ({
  id: String(job.id),
  name: job.name,
  state: stateOf(job.status, job.conclusion),
  description: null,
  url: job.html_url,
  took: job.completed_at === null ? null : time(job.completed_at) - time(job.started_at),
  hasLog: job.completed_at !== null && job.conclusion !== "skipped",
});

const fork = Effect.fn("GitHub.fork")(function* (at: RepositoryAt, { owner, name }: ForkPlace) {
  const answer = yield* Repos.createFork({
    ...placeOf(at),
    ...(owner === undefined ? {} : { organization: owner }),
    ...(name === undefined ? {} : { name }),
  });
  return yield* decodeMade(answer).pipe(
    Effect.map(madeOf),
    Effect.catchTag(
      "SchemaError",
      () =>
        new ForgeProblem({ reason: { _tag: "Unavailable" }, detail: "GitHub did not say what became of the fork." }),
    ),
  );
});

/** Rules that keep a push out. Others are of how commits look, or only against a forced one. */
const PROTECTING = new Set(["update", "pull_request", "required_status_checks", "required_deployments", "merge_queue"]);

const branch = Effect.fn("GitHub.branch")(function* (at: RepositoryAt, name: string) {
  const of = { ...placeOf(at), branch: name };
  const found = Repos.getBranch(of).pipe(
    Effect.map((one) => one.protected),
    // It is not there yet. Rules may be about its name all the same.
    Effect.catchTag("NotFound", () => Effect.succeed(false)),
  );
  const ruled = upTo(Repos.getBranchRules.items({ ...of, per_page: 100 })).pipe(
    Effect.map((rules) => rules.some(({ type }) => PROTECTING.has(type))),
    // The plan of its owner has no rules.
    Effect.catchTag("Forbidden", () => Effect.succeed(false)),
  );
  const [{ default_branch: main }, isProtected, isRuled] = yield* Effect.all([Repos.get(placeOf(at)), found, ruled], {
    concurrency: 3,
  });
  return {
    isMain: name === main,
    isProtected: isProtected || isRuled,
  } satisfies BranchStanding;
});

const fileOf = (path: string) => path.replace(/^\.github\/workflows\//, "");
/** A run can say `release.yml@main`. */
const fileOfRun = (path: string) => fileOf(path).replace(/@.*$/, "");

const WHICH = refused("Say which `workflow`, by its file in `.github/workflows`.");

const runOf = Effect.fn("GitHub.runOf")(function* (at: RepositoryAt, workflow: string | undefined) {
  if (workflow === undefined) {
    return yield* WHICH;
  }
  const place = placeOf(at);
  const [{ full_name: repository }, { path }] = yield* Effect.all(
    [Repos.get(place), Actions.getWorkflow({ ...place, workflow_id: workflow })],
    { concurrency: 2 },
  );
  return { repository, workflow: fileOf(path) } satisfies RunOf;
});

const start = Effect.fn("GitHub.start")(function* (at: RepositoryAt, { workflow, ref, inputs, variables }: NewRun) {
  if (workflow === undefined) {
    return yield* WHICH;
  }
  if (Object.keys(variables).length > 0) {
    return yield* refused("Workflows of GitHub have `inputs` and no `variables`.");
  }
  const place = placeOf(at);
  const started = yield* Actions.createWorkflowDispatch({
    ...place,
    workflow_id: workflow,
    ref: ref ?? (yield* Repos.get(place)).default_branch,
    // It takes only texts.
    inputs: Object.fromEntries(Object.entries(inputs).map(([name, value]) => [name, String(value)])),
    return_run_details: true,
  });
  // The client also takes the empty answer of an older server of one's own.
  return yield* decodeStarted(started).pipe(
    Effect.map(({ workflow_run_id: id, html_url: url }) => ({ id, url })),
    Effect.catchTag(
      "SchemaError",
      () =>
        new ForgeProblem({
          reason: { _tag: "Unavailable" },
          detail: "The workflow runs, but this server does not say which run it is. Do not start it again.",
        }),
    ),
  );
});

const listedOf = (read: Actions.WorkflowRun) => ({
  id: read.id,
  url: read.html_url,
  workflow: fileOfRun(read.path),
  ref: read.head_branch ?? undefined,
  commit: read.head_sha,
  state: stateOf(read.status, read.conclusion),
});

const run = Effect.fn("GitHub.run")(function* (at: RepositoryAt, id: number) {
  const of = { ...placeOf(at), run_id: id };
  const [read, jobs, artifacts] = yield* Effect.all(
    [
      Actions.getWorkflowRun(of),
      upTo(Actions.listJobsForWorkflowRun.items({ ...of, per_page: 100 })),
      upTo(Actions.listWorkflowRunArtifacts.items({ ...of, per_page: 100 })),
    ],
    { concurrency: 3 },
  );
  return {
    ...listedOf(read),
    jobs: jobs.map(jobOf),
    artifacts: artifacts
      .filter(({ expired }) => !expired)
      .map(({ id: artifact, name, size_in_bytes: size }) => ({ id: String(artifact), name, size })),
  };
});

const own = Effect.map(
  upTo(Repos.listForAuthenticatedUser.items({ sort: "pushed", direction: "desc", per_page: 100 }), OWN),
  (all) => all.map((one) => ({ ...madeOf(one), changedAt: one.pushed_at === null ? 0 : time(one.pushed_at) })),
);

export const repos = {
  own,
  create: ({ owner, name, description, isPublic }: NewRepository) => {
    const wanted = { name, private: !isPublic, ...(description === undefined ? {} : { description }) };
    return Effect.map(
      owner === undefined ? Repos.createForAuthenticatedUser(wanted) : Repos.createInOrg({ ...wanted, org: owner }),
      madeOf,
    );
  },
  fork,
  branch,
  releases: (at: RepositoryAt) =>
    Effect.map(upTo(Repos.listReleases.items({ ...placeOf(at), per_page: LISTED }), LISTED), (all) =>
      all.map(releaseOf),
    ),
  release: (at: RepositoryAt, tag: string | undefined) =>
    Effect.map(
      tag === undefined ? Repos.getLatestRelease(placeOf(at)) : Repos.getReleaseByTag({ ...placeOf(at), tag }),
      releaseOf,
    ),
  createRelease: (at: RepositoryAt, { tag, from, title, notes, isDraft, isPrerelease }: NewRelease) =>
    Effect.map(
      Repos.createRelease({
        ...placeOf(at),
        tag_name: tag,
        body: notes,
        draft: isDraft,
        prerelease: isPrerelease,
        ...(title === undefined ? {} : { name: title }),
        ...(from === undefined ? {} : { target_commitish: from }),
      }),
      releaseOf,
    ),
  runOf,
  start,
  run,
  ofRun: (at: RepositoryAt, id: number) =>
    Effect.map(
      Actions.getWorkflowRun({ ...placeOf(at), run_id: id }),
      ({ repository: { full_name: repository }, path }): RunOf => ({ repository, workflow: fileOfRun(path) }),
    ),
  runs: (at: RepositoryAt, { commit, branch: name }: RunsOf) =>
    Effect.map(
      upTo(
        Actions.listWorkflowRunsForRepo.items({
          ...placeOf(at),
          per_page: LISTED,
          ...(commit === undefined ? {} : { head_sha: commit }),
          ...(name === undefined ? {} : { branch: name }),
        }),
        LISTED,
      ),
      (all) => all.map(listedOf),
    ),
  cancel: (at: RepositoryAt, id: number) => Effect.asVoid(Actions.cancelWorkflowRun({ ...placeOf(at), run_id: id })),
};
