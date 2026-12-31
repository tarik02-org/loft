import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as GitHub from "./GitHub.ts";
import * as Workflow from "./Workflow.ts";

/** By it the issue is found again. */
const TITLE = "The slow tests failed at night";

/**
 * Tells of a night whose tests failed. The issue stays open until somebody has seen to it: a green night after a red one
 * may only mean that it goes by chance.
 */
export const tell = Effect.gen(function* () {
  const github = yield* GitHub.GitHub;
  const [server, repository, run] = yield* Config.all([
    Config.String("GITHUB_SERVER_URL"),
    Config.String("GITHUB_REPOSITORY"),
    Config.String("GITHUB_RUN_ID"),
  ]);
  yield* github.tellInIssue(TITLE, `${server}/${repository}/actions/runs/${run} at ${yield* Workflow.commit}`);
});
