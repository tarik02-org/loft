import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as GitHub from "./GitHub.ts";
import * as Workflow from "./Workflow.ts";

// What has passed for the very same files is not done again. The proof is an artifact that `.github/actions/passed`
// leaves: it is called after the tree of Git, which is the same only where all files are, the workflows too.

/** What each job of ci.yml needs to have passed, all of it. */
const PARTS = {
  check: ["check"],
  test: ["test"],
  database: ["database-1", "database-2", "database-3", "database-4"],
  packages: ["packages"],
};

const tree = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const git = ChildProcess.make("git", ["rev-parse", "HEAD^{tree}"]);
  return (yield* spawner.spawn(git).pipe(ChildProcessUtils.checkedText(git.command), Effect.scoped)).trim();
});

/** Where GitHub does not say it, it has not. */
const orNot = (said: Effect.Effect<boolean, GitHub.GitHubError>) =>
  Effect.catchTag(said, "GitHubError", (error) => Effect.as(Effect.logWarning(error.message), false));

/**
 * Says in outputs which jobs are left to do. None are for a push that has a newer one waiting behind it: that begins as
 * soon as this run is over, and has all of it. The output `server` is whether this push is published.
 */
export const leftToDoOf = Effect.fn("Passed.leftToDoOf")(function* (at: string) {
  const github = yield* GitHub.GitHub;
  const isOf = (name: string) => orNot(github.hasArtifact(name));
  const passed = yield* Effect.forEach(Object.entries(PARTS), ([job, parts]) =>
    Effect.map(
      Effect.forEach(parts, (part) => isOf(`passed-${part}-${at}`)),
      (all) => [job, all.every(Boolean)] as const,
    ),
  );
  const isPush = (yield* Config.String("GITHUB_EVENT_NAME")) === "push";
  const number = yield* Config.Int("GITHUB_RUN_NUMBER");
  // Last, so that as many as can be are seen.
  const isOvertaken =
    isPush && (yield* orNot(github.hasNewerRun("ci.yml", yield* Config.String("GITHUB_REF_NAME"), number)));
  yield* Workflow.setOutputs({
    ...Object.fromEntries(passed.map(([job, isPassed]) => [job, String(!isPassed && !isOvertaken)])),
    server: String(isPush && !isOvertaken),
  });
});

/** For what is checked out. */
export const leftToDo = Effect.flatMap(tree, leftToDoOf);
