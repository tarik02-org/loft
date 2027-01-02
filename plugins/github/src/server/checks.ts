import * as Actions from "@distilled.cloud/github/actions";
import * as Checks from "@distilled.cloud/github/checks";
import { upTo } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";

import type { placeOf } from "./meant.ts";

/** The number of the run of Actions that a check is of. Those of others have none. */
export const runOf = ({ html_url: page }: Pick<Checks.CheckRun, "html_url">): number | undefined => {
  const [, run] = /\/actions\/runs\/(\d+)\/job\//.exec(page ?? "") ?? [];
  return run === undefined ? undefined : Number(run);
};

/**
 * The checks of a commit. GitHub also keeps those of a run that another one of the same workflow took the place of. Of
 * these the last one counts, as on its page. Different workflows may call their jobs the same, and then each counts.
 */
export const readChecks = Effect.fn("GitHub.checks")(function* (place: ReturnType<typeof placeOf>, ref: string) {
  const all = yield* upTo(Checks.listForRef.items({ ...place, ref, per_page: 100 }));
  const byName = Map.groupBy(
    all.filter((check) => runOf(check) !== undefined),
    ({ name }) => name,
  );
  if ([...byName.values()].every((same) => new Set(same.map(runOf)).size === 1)) {
    return all;
  }

  const runs = yield* upTo(Actions.listWorkflowRunsForRepo.items({ ...place, head_sha: ref, per_page: 100 })).pipe(
    // An account may be let see checks and not runs.
    Effect.catchTag(["Forbidden", "NotFound"], () => Effect.succeed([])),
  );
  const kindOf = new Map(
    runs.map(({ id, workflow_id: workflow, event, head_branch: branch }) => [
      id,
      JSON.stringify([workflow, event, branch]),
    ]),
  );
  const last = new Map<string, number>();
  const keyed = all.map((check) => {
    const run = runOf(check);
    const kind = run === undefined ? undefined : kindOf.get(run);
    const key = kind === undefined ? undefined : `${kind} ${check.name}`;
    if (key !== undefined) {
      last.set(key, Math.max(last.get(key) ?? 0, check.id));
    }
    return { check, key };
  });
  return keyed.flatMap(({ check, key }) => (key === undefined || last.get(key) === check.id ? [check] : []));
});
