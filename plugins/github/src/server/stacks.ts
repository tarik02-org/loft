import { Query } from "@distilled.cloud/core/query";
import { GitHub } from "@distilled.cloud/github/GraphQL";
import * as Pulls from "@distilled.cloud/github/pulls";
import type { ItemAt, RepositoryAt } from "@loft/plugin-coding/contract/Adapters";
import type { Layer, Stack, StackPlace } from "@loft/plugin-coding/contract/Forge";
import * as Effect from "effect/Effect";

import { placeOf, stateOf } from "./meant.ts";
import { checkedAs } from "./mine.ts";

// Pull requests that stand on each other. GitHub moves those above onto the next branch when one is merged.

const MOST = 100;
/** Only GraphQL says how the checks of all of them are in one answer. */
const readChecks = Query.fn((at: { readonly owner: string; readonly name: string; readonly number: number }) =>
  GitHub.repository({ owner: at.owner, name: at.name })
    .pullRequest({ number: at.number })
    .stack.entries({ first: MOST })
    .pipe(
      Query.map(({ pullRequest }) => ({ number: pullRequest.number, checks: pullRequest.statusCheckRollup.state })),
    ),
);

const placeIn = (
  { number: id, pull_requests: all }: Pulls.GetPullRequestStackResponse,
  number: number,
): StackPlace => ({
  id,
  position: all.findIndex((one) => one.number === number) + 1,
  size: all.length,
});

/** By which its stack is asked for; nothing if it is in none. */
const idOf = Effect.fnUntraced(function* (
  place: ReturnType<typeof placeOf>,
  { number, stack }: Pick<Pulls.PullRequest | Pulls.PullRequestSimple, "number" | "stack">,
) {
  if (stack === undefined || stack === null) {
    return undefined;
  }
  // Not every GitHub says it with the pull request.
  return stack.number ?? (yield* Pulls.listPullRequestStacks({ ...place, pull_request: number }))[0]?.number;
});

/** The whole stack that one is in, with how its checks are unless it is only looked at. */
export const readStack = Effect.fn("GitHub.stack")(function* (at: ItemAt, pull: Pulls.PullRequest, isLook: boolean) {
  const place = placeOf(at);
  const id = yield* idOf(place, pull);
  if (id === undefined) {
    return undefined;
  }
  const [found, checks] = yield* Effect.all(
    [
      Pulls.getPullRequestStack({ ...place, stack_number: id }),
      isLook
        ? Effect.succeed([])
        : // Some tokens may read the rest, and not this.
          Effect.orElseSucceed(
            Effect.map(readChecks({ owner: place.owner, name: place.repo, number: at.number }), (all) => all ?? []),
            () => [],
          ),
    ],
    { concurrency: 2 },
  );
  const checkedOf = new Map(checks.map((one) => [one.number, checkedAs(one.checks)]));
  return {
    ...placeIn(found, at.number),
    base: found.base.ref,
    layers: found.pull_requests.map((one): Layer => ({
      number: one.number,
      title: one.title,
      state: stateOf(one),
      head: one.head.ref,
      checked: checkedOf.get(one.number) ?? null,
    })),
  } satisfies Stack;
});

/**
 * Stacks one on the open pull request whose branch it goes into, or on the stack that this is on top of. Nothing if there
 * is no such one, or GitHub has no stacks there.
 */
export const stackOnto = Effect.fn("GitHub.stackOnto")(function* (at: RepositoryAt, number: number, base: string) {
  const place = placeOf(at);
  const open = yield* Pulls.list({ ...place, state: "open", head: `${place.owner}:${base}`, per_page: 1 });
  const below = open.find((one) => one.number !== number && one.head.ref === base);
  if (below === undefined) {
    return undefined;
  }
  const id = yield* idOf(place, below);
  return yield* (
    id === undefined
      ? Pulls.createPullRequestStack({ ...place, pull_requests: [below.number, number] })
      : Pulls.addPullRequestStack({ ...place, stack_number: id, pull_requests: [number] })
  ).pipe(
    Effect.map((made) => placeIn(made, number)),
    Effect.catchTag("NotFound", () => Effect.undefined),
  );
});

/** Takes the stack apart that one is in. Those that are merged stay as they are. */
export const unstack = Effect.fn("GitHub.unstack")(function* (at: RepositoryAt, pull: Pulls.PullRequest) {
  const place = placeOf(at);
  const id = yield* idOf(place, pull);
  yield* id === undefined ? Effect.void : Pulls.pullRequestStacksUnstack({ ...place, stack_number: id });
});
