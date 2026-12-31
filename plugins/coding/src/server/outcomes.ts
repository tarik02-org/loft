import { ask } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import type { Outcome } from "@loft/domain/ProjectOutcome";
import { Checkouts } from "@loft/plugin/server/Checkouts";
import type { SandboxCheckout } from "@loft/plugin/server/Checkouts";
import { Outcomes } from "@loft/plugin/server/Outcomes";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";

import { isOver, itemKey, shortNameOf } from "../contract/Forge.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { Accounts } from "../contract/Accounts.ts";
import { Forges } from "./Forges.ts";
import { LinkStore } from "./LinkStore.ts";
import type { PullOfProject } from "./LinkStore.ts";

interface Known {
  readonly pulls: ReadonlyArray<PullOfProject>;
  readonly checkouts: ReadonlyArray<SandboxCheckout>;
  /** `#12`, as its host writes it. */
  readonly nameOf: (ref: ItemRef) => string;
}

/** `#12 merged`, `#12 and 2 more merged, #9 closed`. */
function inWords(pulls: ReadonlyArray<PullOfProject>, nameOf: Known["nameOf"]): string {
  const words = (["merged", "closed"] as const).flatMap((state) => {
    const [first, ...others] = pulls.filter((pull) => pull.state === state).toReversed();
    return first === undefined
      ? []
      : [`${nameOf(first.ref)}${others.length === 0 ? "" : ` and ${others.length} more`} ${state}`];
  });
  return words.join(", ");
}

const UNKNOWN = "sandbox not checked yet";

/**
 * What is only in a sandbox and would be lost with it, if anything may be: it stands in a narrow row behind what was merged.
 * `merged` are the last commits of pull requests.
 */
function whyNotLeft({ left }: SandboxCheckout, merged: ReadonlySet<string>): string | undefined {
  if (left === undefined) {
    return UNKNOWN;
  }
  if (left.hasChanges) {
    return "changes not committed";
  }
  return left.commits.every((commit) => merged.has(commit)) ? undefined : "commits not pushed";
}

/** The same one may be in several threads, and seen by several accounts. */
function ownPullsOf(pulls: ReadonlyArray<PullOfProject>): ReadonlyArray<PullOfProject> {
  const own = pulls.filter(({ isOwn }) => isOwn).toSorted((one, other) => (one.endedAt ?? 0) - (other.endedAt ?? 0));
  return [...new Map(own.map((pull) => [itemKey(pull.address, pull.ref), pull])).values()];
}

/** What the pull requests of a project or a thread have come to; the first one that is open where any is. */
function doneBy(pulls: ReadonlyArray<PullOfProject>, nameOf: Known["nameOf"]) {
  const own = ownPullsOf(pulls);
  const open = own.find(({ state }) => state === null || !isOver(state));
  const at = own.at(-1)?.endedAt ?? null;
  return open !== undefined
    ? { _tag: "NotYet" as const, because: `${nameOf(open.ref)} is open` }
    : at === null
      ? undefined
      : { _tag: "Done" as const, at, because: inWords(own, nameOf) };
}

/**
 * The work of a project is done once all of its pull requests are over, and nothing is left in its sandboxes that is
 * nowhere else. Those that it only waits for are the work of others and say nothing. The same goes for each of its threads,
 * but for the sandboxes: nobody knows which thread has worked in a checkout, so that holds only the project.
 */
export function outcomesOf({ pulls, checkouts, nameOf }: Known): ReadonlyArray<Outcome> {
  const merged = new Set(pulls.flatMap(({ state, commit }) => (state === "merged" && commit !== null ? [commit] : [])));
  const ofProjects = Map.groupBy(pulls, ({ projectId }) => projectId);
  const checkoutsOf = Map.groupBy(checkouts, ({ projectId }) => projectId);
  const inSandbox = Map.groupBy(checkouts, ({ environment }) => environment);
  const outcomeOf = (projectId: ProjectId): ReadonlyArray<Outcome> => {
    const own = ofProjects.get(projectId) ?? [];
    const done = doneBy(own, nameOf);
    const ofThreads = [...Map.groupBy(own, ({ threadId }) => threadId)].flatMap(([threadId, its]) => {
      const of = doneBy(its, nameOf);
      return of === undefined ? [] : [{ ...of, projectId, threadId }];
    });
    if (done?._tag === "NotYet") {
      return [{ ...done, projectId }, ...ofThreads];
    }
    const left = (checkoutsOf.get(projectId) ?? []).flatMap((one): ReadonlyArray<Outcome> => {
      const because = whyNotLeft(one, merged);
      const there = new Set((inSandbox.get(one.environment) ?? []).map((beside) => beside.projectId));
      const usedBy = [...there].filter((id) => id !== projectId);
      return because === undefined
        ? []
        : [
            {
              _tag: "NotYet",
              projectId,
              because,
              ...(one.left === undefined ? { uncheckedSandbox: one.environment } : {}),
              ...(usedBy.length === 0 ? {} : { usedBy }),
            },
          ];
    });
    const each = [...new Map(left.map((one) => [JsonText.of(one), one])).values()];
    return [
      ...(done === undefined ? [] : [{ ...done, projectId }]),
      // What the person can do something about comes before what only takes its time.
      ...each.toSorted((one, two) => Number(one.because === UNKNOWN) - Number(two.because === UNKNOWN)),
      ...ofThreads,
    ];
  };
  return [...new Set([...ofProjects.keys(), ...checkoutsOf.keys()])].flatMap(outcomeOf);
}

/** Says of projects and threads whether their pull requests are over. */
export const outcomes = Outcomes.addMade(
  Effect.gen(function* () {
    const accounts = yield* Accounts;
    const checkouts = yield* Checkouts;
    const forges = yield* Forges;
    const store = yield* LinkStore;
    return {
      all: Effect.gen(function* () {
        const adapters = yield* forges.adapters;
        const kinds = new Map((yield* accounts.list).map(({ id, kind }) => [id, kind]));
        return outcomesOf({
          pulls: yield* ask(store.pulls),
          checkouts: yield* checkouts.inSandboxes,
          nameOf: (ref) => {
            const kind = kinds.get(ref.accountId);
            return shortNameOf(ref, kind === undefined ? undefined : adapters.get(kind)?.forge);
          },
        });
      }),
    };
  }),
);
