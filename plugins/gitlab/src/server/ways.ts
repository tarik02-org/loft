import * as Projects from "@distilled.cloud/gitlab/projects";
import type { Host, ItemAt } from "@loft/plugin-coding/contract/Adapters";
import type { MergeMethod } from "@loft/plugin-coding/contract/Forge";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

/** For how long a project is taken to squash as it did, and until it is asked again where it did not say. */
const HOLDS = Duration.minutes(5);
const ASKED_AGAIN = Duration.minutes(1);

interface ProjectAt extends Pick<Host, "address" | "token"> {
  readonly repository: string;
}

/**
 * Knows whether a project lets one choose to squash. Where it does not, GitLab goes by its settings without a word. With
 * a merge commit or without one is the same for all of a project, so that is no choice.
 */
export const makeWays = Effect.fnUntraced(function* () {
  const kept = yield* Cache.makeWith(
    ({ repository: id }: ProjectAt) =>
      Projects.getProject({ id }).pipe(
        Effect.map(({ squash_option: squashing }) => squashing ?? undefined),
        Effect.tapError((error) =>
          Effect.logInfo("GitLab does not say whether a project squashes", { repository: id, error }),
        ),
        Effect.orElseSucceed(() => undefined),
      ),
    {
      capacity: 500,
      requireServicesAt: "lookup",
      timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value !== undefined ? HOLDS : ASKED_AGAIN),
    },
  );

  /** `squashes` is what the settings come to where nobody says how. */
  return Effect.fnUntraced(function* ({ address, token, repository }: ItemAt, squashes: boolean) {
    const squashing = yield* Cache.get(kept, { address, token, repository });
    const both: ReadonlyArray<MergeMethod> = squashes ? ["squash", "merge"] : ["merge", "squash"];

    return squashing === undefined
      ? { methods: both, areMethodsGuessed: true }
      : {
          methods: both.filter((way) => squashing !== (way === "squash" ? "never" : "always")),
        };
  });
});
export type Ways = Effect.Success<ReturnType<typeof makeWays>>;
