import { Query } from "@distilled.cloud/core/query";
import { GitHub } from "@distilled.cloud/github/GraphQL";
import type { Credentials } from "@distilled.cloud/github/Credentials";
import * as Pulls from "@distilled.cloud/github/pulls";
import type { Host, ItemAt, Merge } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { MergeOutcome } from "@loft/plugin-coding/contract/Forge";
import * as JsonText from "@loft/utils/JsonText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { isOwnServer, placeOf } from "./meant.ts";

/** GitHub merges in the background, and says that this can take a few minutes. */
const PATIENCE = Duration.minutes(3);
const LOOKS = Duration.seconds(2);

const isResult = Schema.is(
  Schema.Struct({ status: Schema.String, details: Schema.Struct({ message: Schema.String }) }),
);

/**
 * GitHub answers with how a merge is also where it refuses it (400), or where one is going on (409). The client keeps
 * only the status of a refusal, and so neither why it is one nor by what to ask for the other.
 */
export const tellingMerges = <E, R>(client: HttpClient.HttpClient.With<E, R>) =>
  HttpClient.transform(
    client,
    Effect.fnUntraced(function* (sent, request) {
      const response = yield* sent;
      if (!request.url.endsWith("/merge-async")) {
        return response;
      }
      const told = () =>
        Effect.map(
          Effect.orElseSucceed(response.json, () => undefined),
          (body) =>
            isResult(body)
              ? HttpClientResponse.fromWeb(
                  request,
                  new Response(JsonText.of(body), { headers: { "content-type": "application/json" } }),
                )
              : response,
        );
      return yield* HttpClientResponse.matchStatus(response, {
        400: told,
        409: told,
        orElse: () => Effect.succeed(response),
      });
    }),
  );

type Asking = (
  host: Host,
) => <A, E extends { readonly _tag: string; readonly message: string }>(
  effect: Effect.Effect<A, E, Credentials | HttpClient.HttpClient>,
) => Effect.Effect<A, ForgeProblem>;

const WAYS = { merge: "MERGE", squash: "SQUASH", rebase: "REBASE" } as const;
const mergeOnceReady = Query.fn(
  (input: {
    readonly pullRequestId: string;
    readonly mergeMethod: (typeof WAYS)[keyof typeof WAYS];
    readonly expectedHeadOid: string;
  }) => GitHub.enablePullRequestAutoMerge({ input }).pipe(Query.map((done) => done.clientMutationId)),
);
const dontMerge = Query.fn((pullRequestId: string) =>
  GitHub.disablePullRequestAutoMerge({ input: { pullRequestId } }).pipe(Query.map((done) => done.clientMutationId)),
);

/** Has GitHub merge it once nothing is in the way, or not. */
export const mergeLater = Effect.fn("GitHub.mergeLater")(function* (at: ItemAt, how: Merge | null) {
  const { node_id: pullRequestId } = yield* Pulls.get({ ...placeOf(at), pull_number: at.number });
  yield* how === null
    ? Effect.asVoid(dontMerge(pullRequestId))
    : Effect.asVoid(mergeOnceReady({ pullRequestId, mergeMethod: WAYS[how.method], expectedHeadOid: how.commit }));
});

/** Merges a pull request, with the open ones below it if it is in a stack, and waits for what comes of it. */
export const makeMerge = (asking: Asking) =>
  Effect.fn("GitHub.merge")(function* (at: ItemAt, { method, commit }: Merge) {
    const ask = asking(at);
    const of = { ...placeOf(at), pull_number: at.number };
    const how = { ...of, merge_method: method, sha: commit };
    const begun = Pulls.mergeAsync(how);
    const first = yield* ask(
      isOwnServer(at.address)
        ? // Up to 3.23 they have only the older way, which knows no stacks.
          Effect.catchTag(begun, "NotFound", () =>
            Effect.map(Pulls.merge(how), (details): Pulls.PullRequestMergeAsyncResult => ({
              status: "merged",
              details,
            })),
          )
        : begun,
    );
    const { details } = first;
    const { status, details: said } =
      first.status === "pending" && "uuid" in details
        ? yield* ask(Pulls.getMergeAsyncResult({ ...of, uuid: details.uuid })).pipe(
            Effect.repeat({ until: (now) => now.status !== "pending", schedule: Schedule.spaced(LOOKS) }),
            Effect.timeoutOrElse({
              duration: PATIENCE,
              orElse: () =>
                new ForgeProblem({
                  reason: { _tag: "Unavailable" },
                  detail: "GitHub is still merging it. Look at it again in a few minutes.",
                }),
            }),
          )
        : first;
    const outcomes: Partial<Record<typeof status, MergeOutcome>> = { merged: "merged", enqueued: "queued" };
    return (
      outcomes[status] ??
      (yield* new ForgeProblem({ reason: { _tag: "Refused" }, detail: `GitHub did not merge it: ${said.message}` }))
    );
  });
