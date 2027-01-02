import { Query } from "@distilled.cloud/core/query";
import { GitHub } from "@distilled.cloud/github/GraphQL";
import * as Repos from "@distilled.cloud/github/repos";
import type { Host, ItemAt } from "@loft/plugin-coding/contract/Adapters";
import type { MergeMethod, PullTerms } from "@loft/plugin-coding/contract/Forge";
import { upTo } from "@loft/plugin-coding/contract/adapting";
import { answered } from "@loft/plugin-coding/contract/problem";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { placeOf } from "./meant.ts";
import type { Quota } from "./quota.ts";

/** All that GitHub has. The first one is taken where nobody says how. */
const ALL: ReadonlyArray<MergeMethod> = ["squash", "merge", "rebase"];
const QUEUED_AS = { MERGE: "merge", SQUASH: "squash", REBASE: "rebase" } as const;

/** For how long a repository is taken to allow what it did, and until it is asked again where it did not say. */
const HOLDS = Duration.minutes(5);
const ASKED_AGAIN = Duration.minutes(1);

interface BranchAt extends Pick<Host, "address" | "token"> {
  readonly repository: string;
  readonly branch: string;
}

/**
 * The REST API has these in no pull request, and in the repository only for who may write there. The older rules of a
 * branch are there only for who administers it.
 */
const readSettings = Query.fn((at: { readonly owner: string; readonly name: string; readonly branch: string }) =>
  GitHub.repository({ owner: at.owner, name: at.name }).pipe(
    Query.map((repository) => ({
      squash: repository.squashMergeAllowed,
      merge: repository.mergeCommitAllowed,
      rebase: repository.rebaseMergeAllowed,
      isLinear: repository.ref({ qualifiedName: `refs/heads/${at.branch}` }).refUpdateRule.requiresLinearHistory,
    })),
  ),
);

/** What one rule of a branch leaves. A queue merges in its own way, whatever it is asked for. */
const leftBy = (rule: Repos.RepositoryRuleDetailed): ReadonlyArray<MergeMethod> => {
  if (rule.type === "pull_request") {
    return rule.parameters?.allowed_merge_methods ?? ALL;
  }
  if (rule.type === "merge_queue") {
    return rule.parameters === undefined ? ALL : [QUEUED_AS[rule.parameters.merge_method]];
  }
  return rule.type === "required_linear_history" ? ["squash", "rebase"] : ALL;
};

const readRules = ({ repository, branch }: BranchAt) => {
  const all = upTo(Repos.getBranchRules.items({ ...placeOf({ repository }), branch, per_page: 100 }));
  return all.pipe(
    answered("GitHub"),
    // Servers before 3.11 have no such rules.
    Effect.catchReason("ForgeProblem", "Missing", () => Effect.succeed([])),
  );
};

const readWays = Effect.fn("GitHub.ways")(function* (at: BranchAt) {
  const { owner, repo: name } = placeOf(at);
  const orUnknown = <A, E, R>(read: Effect.Effect<A, E, R>) =>
    read.pipe(
      Effect.tapError((error) =>
        Effect.logInfo("GitHub does not say how a repository merges", { repository: at.repository, error }),
      ),
      Effect.orElseSucceed(() => null),
    );
  const [settings, rules] = yield* Effect.all(
    [orUnknown(readSettings({ owner, name, branch: at.branch })), orUnknown(readRules(at))],
    { concurrency: 2 },
  );

  // The one still holds where GitHub keeps the other to itself, as it does the rules of some private repositories.
  return {
    methods: ALL.filter(
      (way) =>
        settings?.[way] !== false &&
        !(way === "merge" && settings?.isLinear === true) &&
        (rules ?? []).every((rule) => leftBy(rule).includes(way)),
    ),
    isKnown: settings !== null && rules !== null,
  };
});

/** Knows how a repository lets one merge into a branch. */
export const makeWays = Effect.fnUntraced(function* (quota: Quota) {
  const look = Effect.fnUntraced(function* (at: BranchAt) {
    return (yield* quota.isSpent("graphql", at.token)) ? { methods: ALL, isKnown: false } : yield* readWays(at);
  });
  const kept = yield* Cache.makeWith(look, {
    capacity: 500,
    requireServicesAt: "lookup",
    timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value.isKnown ? HOLDS : ASKED_AGAIN),
  });

  return Effect.fnUntraced(function* ({ address, token, repository }: ItemAt, branch: string, isLook: boolean) {
    // Each answer of GraphQL counts, also where nothing has changed.
    if (isLook) {
      return { methods: ALL, areMethodsGuessed: true };
    }

    const { methods, isKnown } = yield* Cache.get(kept, { address, token, repository, branch });

    return isKnown ? { methods } : { methods, areMethodsGuessed: true };
  });
});
export type Ways = Effect.Success<ReturnType<typeof makeWays>>;

const readStanding = Query.fn((at: { readonly owner: string; readonly name: string; readonly number: number }) =>
  GitHub.repository({ owner: at.owner, name: at.name }).pipe(
    Query.map((repository) => ({
      isTurnedOn: repository.autoMergeAllowed,
      mayChange: repository.viewerCanAdminister,
      canWait: repository.pullRequest({ number: at.number }).viewerCanEnableAutoMerge,
      standing: repository.pullRequest({ number: at.number }).mergeStateStatus,
    })),
  ),
);

/** As it calls one that could be merged now. GitHub has none of these wait, also while checks run that it does not require. */
const IS_FREE: ReadonlySet<string | null> = new Set(["CLEAN", "HAS_HOOKS", "UNSTABLE"]);

/** Whether GitHub would merge it later, and why not. */
export const readTerms = Effect.fn("GitHub.terms")(function* (at: ItemAt) {
  const { owner, repo: name } = placeOf(at);
  const found = yield* readStanding({ owner, name, number: at.number });
  const settings = (page: string) =>
    found?.mayChange === true
      ? {
          settings: `${UrlPath.make`${UrlPath.raw(at.address)}/${UrlPath.segments(at.repository)}/settings`}${page}`,
        }
      : {};

  const terms: PullTerms =
    found?.canWait === true
      ? { _tag: "CanWait" }
      : found?.isTurnedOn === false
        ? { _tag: "TurnedOff", ...settings("#merge-button-settings") }
        : IS_FREE.has(found?.standing ?? null)
          ? { _tag: "NothingMissing", ...settings("/rules") }
          : { _tag: "NotNow" };
  return terms;
});
