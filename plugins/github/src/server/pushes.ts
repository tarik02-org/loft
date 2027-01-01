import { graphqlUrl } from "@distilled.cloud/github/GraphQL";
import * as Pulls from "@distilled.cloud/github/pulls";
import * as Repos from "@distilled.cloud/github/repos";
import type { ItemAt } from "@loft/plugin-coding/contract/Adapters";
import { splitMessage } from "@loft/plugin-coding/contract/Forge";
import type { Push } from "@loft/plugin-coding/contract/Forge";
import { upTo } from "@loft/plugin-coding/contract/adapting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { placeOf, time } from "./meant.ts";
import type { Quota } from "./quota.ts";

const withOriginal = Effect.fnUntraced(function* (
  at: ItemAt,
  pull: Pulls.PullRequest,
  pushes: ReadonlyArray<Push>,
  created?: number,
) {
  const first = pushes[0];
  if (!first && created === undefined) {
    return pushes;
  }
  const after = first?.before ?? pull.head.sha;
  const initial = yield* Repos.compareCommits({
    ...placeOf(at),
    basehead: `${pull.base.sha}...${after}`,
    per_page: 1,
  }).pipe(Effect.catchTag(["NotFound", "UnprocessableEntity"], () => Effect.undefined));
  const before = initial?.merge_base_commit.sha;
  if (!before || before === after) {
    return pushes;
  }
  const when = created ?? Math.min(time(pull.created_at), first?.at ?? Infinity);
  return [{ before, after, at: when, title: "Original version" }, ...pushes];
});

/** A fork may have been deleted. */
const repositoryOfHead = (repo: { readonly full_name: string } | null) => repo?.full_name;

const onBranch = Effect.fnUntraced(function* (at: ItemAt, pull: Pulls.PullRequest) {
  const { head } = pull;
  const repository = repositoryOfHead(head.repo);
  if (!repository) {
    return [];
  }
  const place = placeOf({ ...at, repository });
  const activity = yield* Repos.listActivities({
    ...place,
    ref: `refs/heads/${head.ref}`,
    per_page: 100,
    direction: "desc",
    time_period: "year",
  }).pipe(Effect.catchTag(["NotFound", "Forbidden", "UnprocessableEntity"], () => Effect.succeed([])));

  // The branch may have been used again since the pull request was closed.
  const pushes: Array<Push> = [];
  let tip = head.sha;
  let created: number | undefined;
  for (const { before, after, timestamp, activity_type: kind, actor } of activity) {
    if (after !== tip || before === after) {
      continue;
    }
    if (kind === "branch_creation" || /^0+$/.test(before)) {
      created = time(timestamp);
      break;
    }
    const merged = kind === "pr_merge" || kind === "merge_queue_merge";
    if (merged || kind === "push" || kind === "force_push") {
      const title = merged ? "Merge" : kind === "force_push" ? "Force push" : actor ? `Push by ${actor.login}` : "Push";
      pushes.push({ before, after, at: time(timestamp), title });
      tip = before;
    }
  }
  return yield* withOriginal(at, pull, pushes.toReversed(), created);
});

// The generated query client cannot select fields on one member of a union.
const QUERY = `
  query ($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        timelineItems(last: 100, itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT]) {
          nodes { ... on HeadRefForcePushedEvent { beforeCommit { oid } afterCommit { oid } createdAt } }
        }
      }
    }
  }
`;
const Commit = Schema.NullOr(Schema.Struct({ oid: Schema.String }));
const Force = Schema.Struct({ beforeCommit: Commit, afterCommit: Commit, createdAt: Schema.String });
const Timeline = Schema.Struct({ timelineItems: Schema.Struct({ nodes: Schema.Array(Force) }) });
const readTimeline = HttpClientResponse.schemaBodyJson(
  Schema.Struct({ data: Schema.Struct({ repository: Schema.Struct({ pullRequest: Timeline }) }) }),
);

const forcePushes = Effect.fnUntraced(function* (at: ItemAt, api: string) {
  const http = yield* HttpClient.HttpClient;
  const response = yield* HttpClientRequest.post(graphqlUrl(api)).pipe(
    HttpClientRequest.bearerToken(at.token),
    HttpClientRequest.bodyJsonUnsafe({ query: QUERY, variables: { ...placeOf(at), number: at.number } }),
    http.execute,
  );
  const { data } = yield* readTimeline(response);
  return data.repository.pullRequest.timelineItems.nodes.flatMap(
    ({ beforeCommit, afterCommit, createdAt }): ReadonlyArray<Push> =>
      beforeCommit && afterCommit
        ? [{ before: beforeCommit.oid, after: afterCommit.oid, at: time(createdAt), title: "Force push" }]
        : [],
  );
});

export const readPushes = Effect.fn("GitHub.pushes")(function* (at: ItemAt, api: string, quota: Quota) {
  const of = { ...placeOf(at), pull_number: at.number };
  const pull = yield* Pulls.get(of);
  const pushes = yield* onBranch(at, pull);
  if (pushes.length > 0) {
    return pushes;
  }

  // Where activity is unavailable, the surviving commits don't say which were pushed together.
  const commits = yield* upTo(Pulls.listCommits.items({ ...of, per_page: 100 }));
  const forced = (yield* quota.isSpent("graphql", at.token))
    ? []
    : yield* forcePushes(at, api).pipe(
        Effect.catchTag(["HttpClientError", "SchemaError"], () =>
          Effect.as(Effect.logDebug("GitHub force-push history unavailable; showing commits"), []),
        ),
      );
  const latest = forced.at(-1);
  const since: Array<Push> = [];
  let tip = pull.head.sha;
  for (const { sha, parents, commit } of commits.toReversed()) {
    const before = parents[0]?.sha;
    if (tip === latest?.after || !before || sha !== tip) {
      continue;
    }
    since.push({
      before,
      after: sha,
      at: time(commit.committer?.date ?? commit.author?.date ?? pull.created_at),
      title: `Commit: ${splitMessage(commit.message).title || sha.slice(0, 7)}`,
    });
    tip = before;
  }
  return [...(yield* withOriginal(at, pull, forced)), ...since.toReversed()];
});
