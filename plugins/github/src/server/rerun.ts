import * as Actions from "@distilled.cloud/github/actions";
import * as Checks from "@distilled.cloud/github/checks";
import * as Pulls from "@distilled.cloud/github/pulls";
import type { ItemAt } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem, hasFailed } from "@loft/plugin-coding/contract/Forge";
import type { AsSeen } from "@loft/plugin-coding/contract/Forge";
import { asSeen, upTo } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";

import { placeOf } from "./meant.ts";
import { checkOf } from "./pull.ts";

/** The run of Actions that a check is of. Those of others have none. */
const runOf = ({ html_url: page }: Checks.CheckRun) => /\/actions\/runs\/(\d+)\/job\//.exec(page ?? "")?.[1];

/** Runs a check again, or all that failed. A status that somebody has set is none that GitHub could run. */
export const rerun = Effect.fn("GitHub.rerun")(function* (at: ItemAt, check: string | undefined, was?: AsSeen) {
  const place = placeOf(at);
  const { head, title, body } = yield* Pulls.get({ ...place, pull_number: at.number });
  yield* asSeen(was, { title, body: body ?? "", commit: head.sha });
  const all = yield* upTo(Checks.listForRef.items({ ...place, ref: head.sha, per_page: 100 }));
  const wanted = all.filter((run) => (check === undefined ? hasFailed(checkOf(run)) : String(run.id) === check));
  if (wanted.length === 0) {
    return yield* new ForgeProblem({
      reason: { _tag: "Refused" },
      detail:
        check === undefined
          ? "No check of its last commit has failed that GitHub can run again."
          : "Its last commit has no such check.",
    });
  }
  const others = new Set(wanted.flatMap((run) => runOf(run) ?? []));
  const goingOn = all.filter((run) => run.status !== "completed" && others.has(runOf(run) ?? ""));
  if (goingOn.length > 0) {
    return yield* new ForgeProblem({
      reason: { _tag: "Early" },
      detail: `GitHub runs a job again only once all jobs of its workflow are over. Still running: ${goingOn.map(({ name }) => name).join(", ")}.`,
    });
  }
  // Two jobs of one run cannot be asked for one after another, as the run goes on by then.
  const runs = new Set(check === undefined ? wanted.flatMap((run) => runOf(run) ?? []) : []);
  yield* Effect.forEach(runs, (id) => Actions.reRunWorkflowFailedJobs({ ...place, run_id: Number(id) }), {
    discard: true,
  });
  yield* Effect.forEach(
    wanted,
    (run) =>
      runOf(run) === undefined
        ? Checks.runRerequest({ ...place, check_run_id: run.id })
        : check === undefined
          ? Effect.void
          : Actions.runReRunJobForWorkflow({ ...place, job_id: run.id }),
    { discard: true },
  );
  return wanted.map(({ name }) => name);
});
