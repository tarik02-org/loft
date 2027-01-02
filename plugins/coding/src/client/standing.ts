import * as Plural from "@loft/utils/Plural";

import { hasFailed, isOver } from "../contract/Forge.ts";
import type { Check, Pull } from "../contract/Forge.ts";
import { openThreadsOf, reviewersOf } from "./reviews.ts";
import type { Verdict } from "./reviews.ts";

/** Something that keeps a pull request from being merged, or that one wants to know before one does it. */
export type Obstacle =
  | { readonly _tag: "Check"; readonly check: Check }
  /** Who asks for changes, and how many threads nobody has settled. */
  | { readonly _tag: "Review"; readonly critics: ReadonlyArray<string>; readonly threads: number }
  | { readonly _tag: "Conflicts" }
  | { readonly _tag: "Running"; readonly running: number }
  | { readonly _tag: "Unreviewed"; readonly asked: ReadonlyArray<string> }
  /** By a rule of the repository, it needs the commits of its base first. */
  | { readonly _tag: "Behind" }
  | { readonly _tag: "Draft" }
  /** What the repository allows and what the rules of the branch do have nothing in common. */
  | { readonly _tag: "NoWay" }
  /** By a rule of the repository, and none of the others says which. */
  | { readonly _tag: "Blocked" };

export const whoSaid = (pull: Pull, verdict: Verdict): ReadonlyArray<string> =>
  reviewersOf(pull)
    .filter((one) => one.verdict === verdict)
    .map(({ person }) => person.login);

export function obstaclesOf(pull: Pull): ReadonlyArray<Obstacle> {
  const { state, checks, merging, methods, reviewed, isBehind = false } = pull;
  if (isOver(state)) {
    return [];
  }
  const [critics, threads] = [whoSaid(pull, "changesRequested"), openThreadsOf(pull).length];
  const running = checks.filter((check) => check.state === "pending").length;
  const all: ReadonlyArray<Obstacle> = [
    ...checks
      .filter((check) => hasFailed(check) || check.state === "waiting")
      .map((check) => ({ _tag: "Check", check }) as const),
    ...(critics.length > 0 || threads > 0 ? [{ _tag: "Review", critics, threads } as const] : []),
    ...(merging === "conflicts" ? [{ _tag: "Conflicts" } as const] : []),
    ...(methods.length === 0 ? [{ _tag: "NoWay" } as const] : []),
    ...(isBehind ? [{ _tag: "Behind" } as const] : []),
    ...(running > 0 ? [{ _tag: "Running", running } as const] : []),
    ...(reviewed === "required" ? [{ _tag: "Unreviewed", asked: whoSaid(pull, "asked") } as const] : []),
    ...(state === "draft" ? [{ _tag: "Draft" } as const] : []),
  ];
  return all.length === 0 && merging === "blocked" ? [{ _tag: "Blocked" }] : all;
}

/** Whether its host would refuse to merge it. All else is for a person to weigh. */
export const isHeldUp = ({ state, merging, methods }: Pull): boolean =>
  methods.length === 0 || state === "draft" || merging === "conflicts" || merging === "blocked";

/** After who does. */
export const ASKING = "requested changes";

/** One of them in a few words. */
export function wordsOf(obstacle: Obstacle, { base, checks }: Pull): string {
  switch (obstacle._tag) {
    case "Check":
      return `${obstacle.check.name} ${obstacle.check.state === "waiting" ? "needs someone's action" : "failed"}`;
    case "Review":
      return [
        ...(obstacle.critics.length > 0 ? [`${obstacle.critics.join(", ")} ${ASKING}`] : []),
        ...(obstacle.threads > 0 ? [Plural.count(obstacle.threads, "open thread")] : []),
      ].join(", ");
    case "Conflicts":
      return `Conflicts with ${base}`;
    case "Behind":
      return `Behind ${base}`;
    case "Running":
      return `${obstacle.running} of ${Plural.count(checks.length, "check")} ${obstacle.running === 1 ? "is" : "are"} running`;
    case "Unreviewed":
      return `Waiting for a review${obstacle.asked.length > 0 ? ` from ${obstacle.asked.join(", ")}` : ""}`;
    case "Draft":
      return "Draft";
    case "NoWay":
      return "The repository's settings and rules leave no way to merge it";
    case "Blocked":
      return "The repository's rules don't allow merging yet";
  }
}
