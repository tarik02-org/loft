import * as MergeRequests from "@distilled.cloud/gitlab/merge_requests";
import type { ItemAt } from "@loft/plugin-coding/contract/Adapters";
import type { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { accepted, answered } from "@loft/plugin-coding/contract/problem";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

const cancelled = (id: string, number: number) =>
  MergeRequests.createProjectMergeRequestCancelAutoMerge({ id, merge_request_iid: number });
type Cancelled = ReturnType<typeof cancelled>;
type Asking = (effect: Cancelled) => Effect.Effect<Effect.Success<Cancelled>, ForgeProblem>;

/** Takes back that a merge request is merged once it is ready. Servers before 19.5 know that only by its older name. */
export const dontMerge = (
  http: HttpClient.HttpClient,
  { address, token, repository, number }: ItemAt,
  asking: Asking,
) =>
  asking(cancelled(repository, number)).pipe(
    Effect.asVoid,
    Effect.catchTag("ForgeProblem", (error) =>
      error.reason !== "Missing"
        ? Effect.fail(error)
        : http
            .execute(
              HttpClientRequest.post(
                UrlPath.make`${UrlPath.raw(address)}/api/v4/projects/${repository}/merge_requests/${number}/cancel_merge_when_pipeline_succeeds`,
              ).pipe(HttpClientRequest.bearerToken(token)),
            )
            .pipe(Effect.flatMap(accepted("GitLab")), Effect.asVoid, answered("GitLab")),
    ),
  );
