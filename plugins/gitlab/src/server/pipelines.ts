import * as Pipelines from "@distilled.cloud/gitlab/pipelines";
import type { Host } from "@loft/plugin-coding/contract/Adapters";
import type { Check, CheckState } from "@loft/plugin-coding/contract/Forge";
import { upTo } from "@loft/plugin-coding/contract/adapting";
import { answered } from "@loft/plugin-coding/contract/problem";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { LRUCache } from "lru-cache";

// GitLab says `null` for much that its description only calls optional.
export const time = (at: string | null | undefined): number => (at === null || at === undefined ? 0 : Date.parse(at));

export const jobState = ({ status = "", allow_failure: mayFail = false }: Pipelines.APIEntitiesCiJob): CheckState => {
  switch (status) {
    case "success":
      return "success";
    case "failed":
      return mayFail ? "neutral" : "failure";
    case "canceled":
    case "canceling":
      return "cancelled";
    case "skipped":
      return "skipped";
    case "manual":
      // One that nobody has to start holds nothing up.
      return mayFail ? "skipped" : "waiting";
    default:
      return "pending";
  }
};
export const checkOf = ({ duration, started_at: startedAt, ...job }: Pipelines.APIEntitiesCiJob): Check => ({
  id: String(job.id),
  name: job.name ?? "",
  state: jobState(job),
  description: job.stage ?? null,
  url: job.web_url ?? null,
  took: (duration ?? null) === null ? null : Math.round((duration ?? 0) * 1000),
  canRunAgain: true,
  hasLog: (startedAt ?? null) !== null,
});

export interface PipelineNow {
  readonly id: number;
  readonly status: string | null | undefined;
  readonly updatedAt: string | null | undefined;
}
const OVER = new Set(["success", "failed", "canceled", "skipped"]);
/** Those of a pipeline that is over stay as they are until it runs again, so they are read only once. */
export const makeJobsOnce = () => {
  const kept = new LRUCache<string, ReadonlyArray<Pipelines.APIEntitiesCiJob>>({ max: 200 });

  return Effect.fnUntraced(function* (
    { address, token }: Host,
    project: string,
    { id, status, updatedAt }: PipelineNow,
  ) {
    if (!OVER.has(status ?? "") || !updatedAt) {
      return yield* jobsOf(project, id);
    }
    const key = JsonText.of([address, Redacted.value(token), project, id, status, updatedAt]);
    const before = kept.get(key);
    if (before !== undefined) {
      return before;
    }
    const jobs = yield* jobsOf(project, id);
    if (jobs.length > 0) {
      kept.set(key, jobs);
    }
    return jobs;
  });
};
export type JobsOnce = ReturnType<typeof makeJobsOnce>;

/** None of a fork that the account may not see. */
export const jobsOf = (project: string, pipeline: number) => {
  const all = upTo(Pipelines.getProjectPipelineJobs.items({ id: project, pipeline_id: pipeline, per_page: 100 }));
  return all.pipe(
    answered("GitLab"),
    Effect.catchReasons("ForgeProblem", { Forbidden: () => Effect.succeed([]), Missing: () => Effect.succeed([]) }),
  );
};
