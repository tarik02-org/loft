import type { Host, PullRequests } from "@loft/plugin-coding/contract/Adapters";
import { checkedOf, ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { accepted, answered } from "@loft/plugin-coding/contract/problem";
import * as JsonText from "@loft/utils/JsonText";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { jobState } from "./pipelines.ts";

/**
 * GitLab weighs a query before it answers, by how many of each it may find, and takes up to 250 of somebody who is signed
 * in. This one is 138 with fifty, and a project by itself for each would be over that with a few.
 */
const QUERY = `
  query ($projects: [String!], $numbers: [String!], $most: Int) {
    projects(fullPaths: $projects, first: $most) {
      nodes {
        id
        fullPath
        mergeRequests(iids: $numbers, first: $most) {
          nodes {
            id
            iid
            state
            draft
            updatedAt
            diffHeadSha
            detailedMergeStatus
            conflicts
            approved
            approvedBy(first: 20) { nodes { id } }
            userNotesCount
            headPipeline {
              id
              status
              updatedAt
              jobs(statuses: [FAILED], retried: false, first: 20) { nodes { id } }
              stages(first: 30) { nodes { id status } }
            }
          }
        }
      }
    }
  }
`;
const AT_ONCE = 50;

/** For how long a server is asked as before that does not know the query, as it may be a newer one by then. */
const WITHOUT = Duration.toMillis(Duration.hours(1));

const listOf = <Item extends Schema.Top>(item: Item) => Schema.Struct({ nodes: Schema.NullOr(Schema.Array(item)) });
const Ids = Schema.NullOr(listOf(Schema.Struct({ id: Schema.String })));
const Stages = Schema.NullOr(listOf(Schema.Struct({ id: Schema.String, status: Schema.NullOr(Schema.String) })));
const Merge = Schema.Struct({
  id: Schema.String,
  iid: Schema.String,
  state: Schema.String,
  draft: Schema.Boolean,
  updatedAt: Schema.String,
  diffHeadSha: Schema.NullOr(Schema.String),
  detailedMergeStatus: Schema.NullOr(Schema.String),
  conflicts: Schema.Boolean,
  approved: Schema.Boolean,
  approvedBy: Ids,
  userNotesCount: Schema.NullOr(Schema.Int),
  headPipeline: Schema.NullOr(
    Schema.Struct({ id: Schema.String, status: Schema.String, updatedAt: Schema.String, jobs: Ids, stages: Stages }),
  ),
});
type Merge = typeof Merge.Type;
const Answer = Schema.Struct({
  data: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        projects: Schema.NullOr(
          listOf(
            Schema.Struct({ id: Schema.String, fullPath: Schema.String, mergeRequests: Schema.NullOr(listOf(Merge)) }),
          ),
        ),
      }),
    ),
  ),
  errors: Schema.optionalKey(Schema.Array(Schema.Struct({ message: Schema.String }))),
});
const readAnswer = HttpClientResponse.schemaBodyJson(Answer);

/** GitLab finds out whether it can be merged only once somebody reads it by the REST API. */
const UNKNOWN = new Set([null, "UNCHECKED", "CHECKING", "PREPARING", "APPROVALS_SYNCING"]);

const idsOf = (list: typeof Ids.Type) => (list?.nodes ?? []).map(({ id }) => id).toSorted();
const pipelineMark = ({ stages: _stages, jobs, ...pipeline }: NonNullable<Merge["headPipeline"]>) => ({
  ...pipeline,
  jobs: idsOf(jobs),
});
const markOf = ({ id: _id, approvedBy, headPipeline, ...merge }: Merge): string | null =>
  UNKNOWN.has(merge.detailedMergeStatus)
    ? null
    : JsonText.of({
        ...merge,
        approvedBy: idsOf(approvedBy),
        pipeline: headPipeline === null ? null : pipelineMark(headPipeline),
      });

type Marks = NonNullable<PullRequests["marks"]>;
type Items = Parameters<Marks>[1];

export const keyOf = (repository: string, number: number | string) => `${repository.toLowerCase()}!${number}`;

/** What GitLab knows a merge request by, which its live events are asked with. */
export interface Place {
  readonly project: string;
  readonly merge: string;
  /** Those of its last pipeline that go on. */
  readonly stages: ReadonlyArray<string>;
}

const placeOf = (project: string, { id: merge, headPipeline }: Merge): Place => ({
  project,
  merge,
  stages: (headPipeline?.stages?.nodes ?? []).flatMap(({ id, status }) =>
    jobState({ status: status?.toLowerCase() }) === "pending" ? [id] : [],
  ),
});

/** Asks for many merge requests at once, wherever they are, how each is as far as a look would tell. */
export const makeMarks = (
  http: HttpClient.HttpClient,
  learn: (address: string, item: Items[number], place: Place) => Effect.Effect<void> = () => Effect.void,
) => {
  /** Until when in milliseconds, by the server and the token. */
  const without = new Map<string, number>();

  const ask = Effect.fnUntraced(function* ({ address, token }: Host, items: Items) {
    const response = yield* HttpClientRequest.post(UrlPath.make`${UrlPath.raw(address)}/api/graphql`).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.bodyJsonUnsafe({
        query: QUERY,
        variables: {
          projects: Arr.dedupe(items.map(({ repository }) => repository)),
          numbers: Arr.dedupe(items.map(({ number }) => String(number))),
          most: AT_ONCE,
        },
      }),
      http.execute,
      Effect.flatMap(accepted("GitLab")),
    );
    const { data, errors = [] } = yield* readAnswer(response).pipe(
      Effect.catchTag(
        "SchemaError",
        ({ message }) => new ForgeProblem({ reason: { _tag: "Refused" }, detail: message }),
      ),
    );
    const projects = data?.projects?.nodes;
    if (projects === undefined || projects === null) {
      return yield* new ForgeProblem({
        reason: { _tag: "Refused" },
        detail: errors.map(({ message }) => message).join(" "),
      });
    }
    for (const { id, fullPath, mergeRequests } of projects) {
      for (const merge of mergeRequests?.nodes ?? []) {
        yield* learn(address, { repository: fullPath, number: Number(merge.iid) }, placeOf(id, merge));
      }
    }
    // The same number may be in several of the projects, so there can be more than was asked for.
    const merges = new Map(
      projects.flatMap(({ fullPath, mergeRequests }) =>
        (mergeRequests?.nodes ?? []).map((merge) => [keyOf(fullPath, merge.iid), merge] as const),
      ),
    );
    return items.map(({ repository, number }) => merges.get(keyOf(repository, number)) ?? null);
  });

  const read = Effect.fn("GitLab.marks")(function* (host: Host, items: Items) {
    const now = yield* Clock.currentTimeMillis;
    const key = JsonText.of([host.address, Redacted.value(host.token)]);
    if ((without.get(key) ?? 0) > now) {
      return items.map(() => null);
    }
    const unavailable = () =>
      Effect.sync(() => {
        without.set(key, now + WITHOUT);
        return items.map(() => null);
      });

    return yield* Effect.forEach(Arr.chunksOf(items, AT_ONCE), (some) => ask(host, some)).pipe(
      Effect.map((all) => all.flat()),
      answered("GitLab"),
      Effect.catchReasons("ForgeProblem", { Refused: unavailable, Forbidden: unavailable, Missing: unavailable }),
    );
  });

  const marks: Marks = (host, items) =>
    Effect.map(read(host, items), (all) => all.map((merge) => (merge === null ? null : markOf(merge))));
  const checks = (host: Host, items: Items) =>
    Effect.map(read(host, items), (all) =>
      all.map((merge) => {
        if (merge === null) {
          return undefined;
        }
        const status = merge.headPipeline?.status.toLowerCase();
        return status === undefined ? null : checkedOf([{ state: jobState({ status }) }]);
      }),
    );
  return { marks, checks };
};
