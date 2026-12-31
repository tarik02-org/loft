import type { Handler } from "@loft/mcp/testing/servers";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const decodeAssignees = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ assignees: Schema.Array(Schema.String) })),
);

const ann = { id: 97, login: "ann", avatar_url: "https://avatars.example/ann", type: "User" };
const said = (id: number, more: object = {}) => ({
  id,
  user: ann,
  body: `said ${id}`,
  created_at: "2026-01-01T10:00:00Z",
  updated_at: "2026-01-01T10:00:00Z",
  html_url: `https://github.example/${id}`,
  ...more,
});
const COMMIT = "abc";

/** What the host answers, for tests to change. */
export const makeHost = () => ({
  comments: [said(1)],
  /** Of the only check. */
  isRunning: false,
  /** Whether the only discussion about code is. */
  isResolved: false,
  /** Whose the pull request is. */
  assignees: Array.of<string>(),
  /** What it answers instead, to everything or to GraphQL alone. */
  refusal: undefined as (() => Response) | undefined,
  /** What it says of limits with each answer. */
  limits: {} as Record<string, string>,
  requests: Array.of<{ readonly path: string; readonly status: number; readonly authorization: string | null }>(),
  say(id: number) {
    this.comments = [...this.comments, said(id)];
  },
});
export type Host = ReturnType<typeof makeHost>;

const answerOf = (host: Host, path: string): unknown => {
  switch (path) {
    case "/user":
      return ann;
    case "/user/97":
      return { ...ann, name: "Ann Lee" };
    case "/search/users":
      return { total_count: 1, incomplete_results: false, items: [{ ...ann, score: 1 }] };
    case "/repos/acme/app":
      return { default_branch: "main", permissions: { push: true, pull: true }, archived: false };
    case "/repos/acme/app/pulls/7":
      return {
        number: 7,
        html_url: "https://github.example/acme/app/pull/7",
        title: "Fix login",
        state: "open",
        draft: false,
        merged_at: null,
        user: ann,
        body: "",
        labels: [],
        created_at: "2026-01-01T10:00:00Z",
        updated_at: "2026-01-01T10:00:00Z",
        head: { ref: "fix-login", sha: COMMIT },
        base: { ref: "main", repo: {} },
        assignees: host.assignees.map((login) => ({ ...ann, login })),
        requested_reviewers: [],
        requested_teams: [],
        mergeable: true,
        mergeable_state: "clean",
        commits: 1,
        additions: 1,
        deletions: 1,
        changed_files: 1,
      };
    case `/repos/acme/app/commits/${COMMIT}/check-runs`:
      return {
        total_count: 1,
        check_runs: [
          {
            id: 1,
            name: "test",
            status: host.isRunning ? "in_progress" : "completed",
            conclusion: host.isRunning ? null : "success",
            started_at: "2026-01-01T10:00:00Z",
            completed_at: host.isRunning ? null : "2026-01-01T10:01:00Z",
            html_url: null,
            details_url: null,
            output: { title: null },
          },
        ],
      };
    case `/repos/acme/app/commits/${COMMIT}/status`:
      return { state: "success", statuses: [] };
    case "/repos/acme/app/issues/7/assignees":
      return { assignees: host.assignees.map((login) => ({ ...ann, login })) };
    case "/repos/acme/app/issues/7/comments":
      return host.comments;
    case "/repos/acme/app/pulls/7/reviews":
      return [];
    case "/repos/acme/app/pulls/7/comments":
      return [said(100, { path: "a.ts", line: 4, diff_hunk: "@@ -4 +4 @@\n-one\n+two" })];
    case "/graphql": {
      const node = { isResolved: host.isResolved, isOutdated: false, line: 4 };
      const nodes = [{ ...node, comments: { nodes: [{ databaseId: 100 }], edges: [{ node: { databaseId: 100 } }] } }];
      return {
        data: {
          repository: { pullRequest: { reviewThreads: { nodes, edges: nodes.map((one) => ({ node: one })) } } },
        },
      };
    }
    default:
      return undefined;
  }
};

const etagOf = (text: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).pipe(
    Effect.map((hash) => `W/"${Buffer.from(hash).toString("hex")}"`),
  );

/** GitHub on a server of one's own, with one pull request, `acme/app#7`. It notes each request that comes in. */
export const hostHandler = (host: Host): Handler =>
  Effect.fnUntraced(function* (request) {
    const { pathname } = new URL(request.url);
    const path = pathname.replace(/^\/api(?:\/v3)?/, "");
    const authorization = request.headers.get("authorization");
    const answered = (response: Response) => {
      host.requests.push({ path, status: response.status, authorization });
      return response;
    };
    if (host.refusal !== undefined) {
      return answered(host.refusal());
    }
    if (request.method === "POST" && path.endsWith("/assignees")) {
      const { assignees } = decodeAssignees(yield* Effect.promise(() => request.text()));
      host.assignees.push(...assignees);
    }
    const answer = answerOf(host, path);
    if (answer === undefined) {
      return answered(Response.json({ message: "Not Found" }, { status: 404 }));
    }
    const text = JSON.stringify(answer);
    if (request.method !== "GET") {
      return answered(new Response(text, { headers: { "content-type": "application/json", ...host.limits } }));
    }
    const etag = yield* etagOf(`${authorization} ${text}`);
    return answered(
      request.headers.get("if-none-match") === etag
        ? new Response(null, { status: 304, headers: { etag, ...host.limits } })
        : new Response(text, { headers: { "content-type": "application/json", etag, ...host.limits } }),
    );
  });
