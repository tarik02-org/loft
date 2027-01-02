import * as Branches from "@distilled.cloud/gitlab/branches";
import * as Namespaces from "@distilled.cloud/gitlab/namespaces";
import * as Pipelines from "@distilled.cloud/gitlab/pipelines";
import * as Projects from "@distilled.cloud/gitlab/projects";
import * as ProtectedBranches from "@distilled.cloud/gitlab/protected_branches";
import * as Releases from "@distilled.cloud/gitlab/releases";
import { matches } from "@loft/domain/Access";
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
import { LISTED, OWN, upTo } from "@loft/plugin-coding/contract/adapting";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";

import { checkOf, jobState, jobsOf, time } from "./pipelines.ts";

// Projects as a whole: making them, their releases and their pipelines.

const madeOf = (project: Projects.APIEntitiesProject): MadeRepository => ({
  repository: project.path_with_namespace ?? "",
  url: project.web_url ?? "",
  clone: project.http_url_to_repo ?? "",
  isPublic: project.visibility === "public",
});

const releaseOf = (
  { address, repository }: RepositoryAt,
  { tag_name: tag = "", ...release }: Releases.APIEntitiesRelease,
): Release => ({
  tag,
  title: release.name ?? tag,
  url: UrlPath.make`${UrlPath.raw(address)}/${UrlPath.segments(repository)}/-/releases/${tag}`,
  notes: release.description ?? "",
  isDraft: false,
  isPrerelease: false,
  at: time(release.released_at ?? release.created_at),
  files: (release.assets?.links ?? []).flatMap(({ name }) => name ?? []),
});

const mainOf = ({ repository: id }: RepositoryAt) =>
  Effect.map(Projects.getProject({ id }), ({ default_branch: main }) => main ?? "main");

const create = Effect.fn("GitLab.create")(function* ({ owner, name, description, isPublic }: NewRepository) {
  const group = owner === undefined ? undefined : yield* Namespaces.getNamespace({ id: owner });
  return madeOf(
    yield* Projects.createProject({
      name,
      path: name,
      visibility: isPublic ? "public" : "private",
      ...(description === undefined ? {} : { description }),
      ...(group?.id === undefined ? {} : { namespace_id: group.id }),
    }),
  );
});

const release = Effect.fn("GitLab.release")(function* (at: RepositoryAt, tag: string | undefined) {
  const { repository: id } = at;
  if (tag !== undefined) {
    return releaseOf(at, yield* Releases.getProjectRelease({ id, tag_name: tag }));
  }
  const [latest] = yield* upTo(Releases.getProjectReleases.items({ id, per_page: 1 }), 1);
  return latest === undefined
    ? yield* new ForgeProblem({ reason: { _tag: "Missing" }, detail: "It has no release yet." })
    : releaseOf(at, latest);
});

const createRelease = Effect.fn("GitLab.createRelease")(function* (
  at: RepositoryAt,
  { tag, from, title, notes }: NewRelease,
) {
  const made = yield* Releases.createProjectRelease({
    id: at.repository,
    tag_name: tag,
    // It counts only if there is no such tag, and has to be said then.
    ref: from ?? (yield* mainOf(at)),
    description: notes,
    ...(title === undefined ? {} : { name: title }),
  });
  return releaseOf(at, made);
});

const branch = Effect.fn("GitLab.branch")(function* (at: RepositoryAt, name: string) {
  const { repository: id } = at;
  const byName = upTo(ProtectedBranches.getProjectProtectedBranches.items({ id, per_page: 100 })).pipe(
    Effect.map((all) => all.some(({ name: pattern = "" }) => matches(pattern, name))),
    // Not every member may see them.
    Effect.catchTag("Forbidden", () => Effect.undefined),
  );
  const found = Branches.getProjectRepositoryBranch({ id, branch: name }).pipe(
    Effect.map((one) => one.protected),
    // One that is not there yet may be protected by its name.
    Effect.catchTag("NotFound", () => byName),
  );
  const [main, isProtected] = yield* Effect.all([mainOf(at), found], { concurrency: 2 });
  return { isMain: name === main, isProtected } satisfies BranchStanding;
});

const ONLY_ONE = new ForgeProblem({
  reason: { _tag: "Refused" },
  detail: "GitLab has one pipeline and no workflows to choose from: leave out `workflow`.",
});

const runOf = Effect.fn("GitLab.runOf")(function* ({ repository: id }: RepositoryAt, workflow: string | undefined) {
  if (workflow !== undefined) {
    return yield* ONLY_ONE;
  }
  const { path_with_namespace: repository = id } = yield* Projects.getProject({ id });
  return { repository, workflow } satisfies RunOf;
});

const start = Effect.fn("GitLab.start")(function* (at: RepositoryAt, { workflow, ref, inputs, variables }: NewRun) {
  if (workflow !== undefined) {
    return yield* ONLY_ONE;
  }
  const { id = 0, web_url: url = "" } = yield* Pipelines.createProjectPipeline({
    id: at.repository,
    ref: ref ?? (yield* mainOf(at)),
    ...(Object.keys(inputs).length === 0 ? {} : { inputs }),
    ...(Object.keys(variables).length === 0
      ? {}
      : { variables: Object.entries(variables).map(([key, value]) => ({ key, value })) }),
  });
  return { id, url };
});

const listedOf = ({ id = 0, ...read }: Pipelines.APIEntitiesCiPipelineBasic) => ({
  id,
  url: read.web_url ?? "",
  workflow: undefined,
  ref: read.ref,
  commit: read.sha,
  state: jobState(read),
});

const run = Effect.fn("GitLab.run")(function* ({ repository: id }: RepositoryAt, pipeline: number) {
  const [read, jobs] = yield* Effect.all(
    [Pipelines.getProjectPipeline({ id, pipeline_id: pipeline }), jobsOf(id, pipeline)],
    { concurrency: 2 },
  );
  return {
    ...listedOf(read),
    jobs: jobs.map(checkOf),
    // All that a job leaves is one archive.
    artifacts: jobs.flatMap(({ id: job, name = "", artifacts_file: file }) =>
      (file ?? null) === null ? [] : [{ id: String(job), name, size: file?.size }],
    ),
  };
});

const own = Effect.map(
  upTo(
    Projects.getProjects.items({ membership: true, order_by: "last_activity_at", sort: "desc", per_page: 100 }),
    OWN,
  ),
  (all) => all.map((one) => ({ ...madeOf(one), changedAt: time(one.last_activity_at) })),
);

export const repos = {
  own,
  create,
  fork: ({ repository: id }: RepositoryAt, { owner, name }: ForkPlace) =>
    Effect.map(
      Projects.createProjectFork({
        id,
        ...(owner === undefined ? {} : { namespace_path: owner }),
        ...(name === undefined ? {} : { name, path: name }),
      }),
      madeOf,
    ),
  branch,
  releases: (at: RepositoryAt) =>
    Effect.map(upTo(Releases.getProjectReleases.items({ id: at.repository, per_page: LISTED }), LISTED), (all) =>
      all.map((one) => releaseOf(at, one)),
    ),
  release,
  createRelease,
  runOf,
  start,
  run,
  ofRun: (at: RepositoryAt, id: number) =>
    Effect.andThen(Pipelines.getProjectPipeline({ id: at.repository, pipeline_id: id }), runOf(at, undefined)),
  runs: ({ repository: id }: RepositoryAt, { commit, branch: ref }: RunsOf) =>
    Effect.map(
      upTo(
        Pipelines.getProjectPipelines.items({
          id,
          per_page: LISTED,
          ...(commit === undefined ? {} : { sha: commit }),
          ...(ref === undefined ? {} : { ref }),
        }),
        LISTED,
      ),
      (all) => all.map(listedOf),
    ),
  cancel: ({ repository: id }: RepositoryAt, pipeline: number) =>
    Effect.asVoid(Pipelines.createProjectPipelineCancel({ id, pipeline_id: pipeline })),
};
