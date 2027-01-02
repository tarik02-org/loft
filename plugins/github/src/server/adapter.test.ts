import { Exhausted } from "@loft/plugin-coding/contract/Adapters";
import { AccountId, ForgeProblem, checkedOf, mergedWith } from "@loft/plugin-coding/contract/Forge";
import { commitOn, itemOn } from "@loft/plugin-coding/pages";
import { pictureOnHost, videoOnHost } from "@loft/plugin-coding/contract/pictures";
import { answering, reply } from "@loft/plugin-coding/testing/answering";
import type { Reply } from "@loft/plugin-coding/testing/answering";
import type { Check } from "@loft/plugin-coding/contract/Forge";
import * as Clock from "effect/Clock";
import * as TestClock from "effect/testing/TestClock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import { expect, it } from "@effect/vitest";

import { FORGE, apiOf, makeAdapter } from "./adapter.ts";

/** GitHub, as far as it answers these, by method and path. Whatever else is asked for is missing. */
const adapterFor = (answers: Readonly<Record<string, unknown>>) => {
  const { asked, http } = answering({ answers, missing: { message: "Not Found" } });
  return {
    asked,
    adapter: Effect.runSync(makeAdapter().pipe(Effect.provideService(HttpClient.HttpClient, http))),
  };
};

const HOST = { address: "https://github.com", token: Redacted.make("secret-token"), username: null };
const APP = { ...HOST, repository: "acme/app" };
const REPO = "api.github.com/repos/acme/app";
/** By their first letter, so that each has another ID. */
const idOf = (login: string) => login.charCodeAt(0);
const user = (login: string, type = "User") => ({
  id: idOf(login),
  login,
  avatar_url: `https://avatars/${login}`,
  type,
});

const pull = {
  number: 12,
  html_url: "https://github.com/acme/app/pull/12",
  title: "Fix login",
  state: "open",
  draft: false,
  merged_at: null,
  user: user("ann"),
  body: "It was broken.",
  labels: [{ name: "bug", color: "ff0000" }],
  created_at: "2026-01-01T10:00:00Z",
  updated_at: "2026-01-02T10:00:00Z",
  head: { ref: "fix-login", sha: "abc" },
  // GitHub leaves out what the repository allows, whoever asks.
  base: { ref: "main", repo: {} },
  requested_reviewers: [user("bob")],
  requested_teams: [],
  mergeable: true,
  mergeable_state: "blocked",
  commits: 2,
  additions: 10,
  deletions: 3,
  changed_files: 2,
};
const run = (more: object) => ({
  id: 7,
  name: "test",
  status: "completed",
  conclusion: "success",
  started_at: "2026-01-01T10:00:00Z",
  completed_at: "2026-01-01T10:01:30Z",
  html_url: "https://github.com/acme/app/actions/runs/1/job/7",
  details_url: null,
  output: { title: null },
  app: { slug: "github-actions" },
  ...more,
});
const said = (id: number, more: object) => ({
  id,
  user: user("bob"),
  body: `said ${id}`,
  created_at: `2026-01-01T1${id % 10}:00:00Z`,
  html_url: `https://github.com/acme/app/pull/12#${id}`,
  ...more,
});

/** What a repository allows, as only GraphQL says it. */
const SETTINGS = { squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: true, ref: null };

const HUNK = "@@ -4,2 +4 @@\n-one\n two";

const answers = {
  [`GET ${REPO}/pulls/12`]: pull,
  [`GET ${REPO}/commits/abc/check-runs`]: {
    total_count: 3,
    check_runs: [
      run({}),
      run({ id: 8, name: "build", status: "in_progress", conclusion: null, completed_at: null }),
      run({ id: 9, name: "lint", conclusion: "timed_out" }),
    ],
  },
  [`GET ${REPO}/commits/abc/status`]: {
    state: "pending",
    statuses: [{ context: "ci/deploy", state: "pending", description: "Waits", target_url: "https://ci" }],
  },
  [`GET ${REPO}/issues/12/comments`]: [said(1, {})],
  [`GET ${REPO}/pulls/12/reviews`]: [
    { id: 1, user: user("bob"), body: "", state: "COMMENTED", submitted_at: "2026-01-01T09:00:00Z", html_url: "u" },
    {
      id: 2,
      user: user("bob"),
      body: "Not yet",
      state: "CHANGES_REQUESTED",
      submitted_at: "2026-01-01T19:00:00Z",
      html_url: "u",
    },
    { id: 3, user: user("eve"), body: "", state: "APPROVED", submitted_at: "2026-01-01T20:00:00Z", html_url: "u" },
    { id: 4, user: user("bob"), body: "Fine", state: "APPROVED", submitted_at: "2026-01-01T21:00:00Z", html_url: "u" },
  ],
  [`GET ${REPO}/pulls/12/comments`]: [
    said(2, { path: "src/a.ts", line: 4, side: "LEFT", diff_hunk: HUNK }),
    said(3, { path: "src/a.ts", line: 4, in_reply_to_id: 2, user: user("robot[bot]", "Bot") }),
  ],
  [`GET ${REPO}/rules/branches/main`]: [],
  "POST api.github.com/graphql": {
    data: {
      repository: {
        ...SETTINGS,
        pullRequest: {
          reviewThreads: {
            edges: [
              {
                node: {
                  id: "PRRT_2",
                  isResolved: true,
                  isOutdated: false,
                  line: 5,
                  comments: { edges: [{ node: { databaseId: 2 } }] },
                },
              },
            ],
            nodes: [{ isResolved: true, isOutdated: false, line: 5, comments: { nodes: [{ databaseId: 2 }] } }],
          },
        },
      },
    },
  },
};

it.live("reads a pull request with its checks and all that was said about it, in the order it was", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor(answers);
    const read = yield* adapter.code.pull({ ...APP, number: 12 });
    expect(read).toMatchObject({
      number: 12,
      state: "open",
      head: "fix-login",
      base: "main",
      author: { login: "ann", isBot: false },
      labels: [{ name: "bug", color: "#ff0000" }],
      merging: "blocked",
      methods: ["squash", "rebase"],
      // The last word of each reviewer counts.
      reviewed: "approved",
    });
    expect(read.checks.map(({ id, state, took, hasLog }) => ({ id, state, took, hasLog }))).toEqual([
      { id: "7", state: "success", took: 90_000, hasLog: true },
      { id: "8", state: "pending", took: null, hasLog: false },
      { id: "9", state: "failure", took: 90_000, hasLog: true },
      { id: "ci/deploy", state: "pending", took: null, hasLog: false },
    ]);
    expect(
      read.entries.map((entry) =>
        entry._tag === "Discussion"
          ? {
              at: `${entry.path}:${entry.line}`,
              isResolved: entry.isResolved,
              side: entry.side,
              hunk: entry.hunk,
              by: entry.comments.map(({ author }) => author),
            }
          : { says: entry.comment.body, verdict: entry._tag === "Reviewed" ? entry.verdict : undefined },
      ),
    ).toEqual([
      { says: "said 1" },
      {
        at: "src/a.ts:5",
        isResolved: true,
        side: "old",
        hunk: HUNK,
        by: [expect.objectContaining({ login: "bob" }), expect.objectContaining({ login: "robot[bot]", isBot: true })],
      },
      { says: "Not yet", verdict: "changesRequested" },
      { says: "", verdict: "approved" },
      { says: "Fine", verdict: "approved" },
    ]);
  }),
);

/** What was asked that changes something, and with what. */
const writesIn = (asked: ReturnType<typeof adapterFor>["asked"]) =>
  asked.filter(({ route }) => !route.startsWith("GET")).map(({ route, json }) => [route.replace(REPO, ""), json]);

it.live("changes only what is wanted, takes away only what is there, and answers how it is then", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/pulls/12`]: { ...pull, node_id: "PR_12", assignees: [user("ann")] },
      [`POST ${REPO}/pulls/12/requested_reviewers`]: reply(201, pull),
      [`DELETE ${REPO}/pulls/12/requested_reviewers`]: pull,
      [`POST ${REPO}/issues/12/assignees`]: reply(201, { assignees: [user("ann"), user("eve")] }),
      [`POST ${REPO}/issues/12/labels`]: [],
      [`DELETE ${REPO}/issues/12/labels/bug`]: [],
      [`PATCH ${REPO}/pulls/12`]: pull,
      "POST api.github.com/graphql": { data: { convertPullRequestToDraft: { clientMutationId: null } } },
    });
    const now = yield* adapter.code.update(
      { ...APP, number: 12 },
      {
        title: "Fix sign-in",
        base: "next",
        isDraft: true,
        labels: { add: ["e2e"], remove: ["Bug", "gone"] },
        reviewers: { add: ["kim"], remove: ["bob", "dan"] },
        assignees: { add: ["Eve"], remove: ["dan"] },
      },
    );
    expect(writesIn(asked)).toEqual([
      ["POST /pulls/12/requested_reviewers", { reviewers: ["kim"] }],
      ["DELETE /pulls/12/requested_reviewers", { reviewers: ["bob"] }],
      ["POST /issues/12/assignees", { assignees: ["Eve"] }],
      ["POST /issues/12/labels", { labels: ["e2e"] }],
      ["DELETE /issues/12/labels/bug", undefined],
      ["POST api.github.com/graphql", expect.anything()],
      ["PATCH /pulls/12", { title: "Fix sign-in", base: "next" }],
    ]);
    expect(asked.find(({ route }) => route.endsWith("/graphql"))?.body).toContain("PR_12");
    expect(now).toMatchObject({ number: 12, reviewers: [{ login: "bob" }], assignees: [{ login: "ann" }] });
  }),
);

it.live("says whom GitHub left out without a word, and what was changed before that", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/pulls/12`]: pull,
      [`POST ${REPO}/pulls/12/requested_reviewers`]: reply(201, pull),
      [`POST ${REPO}/issues/12/assignees`]: reply(201, { assignees: [] }),
    });
    const problem = yield* Effect.flip(
      adapter.code.update(
        { ...APP, number: 12 },
        { state: "closed", reviewers: { add: ["kim"], remove: [] }, assignees: { add: ["zoe"], remove: [] } },
      ),
    );
    expect(problem.reason._tag).toBe("Refused");
    expect(problem.message).toContain("zoe");
    expect(problem.message).toContain("Changed before that: reviewers");
    // It is still open.
    expect(asked.map(({ route }) => route)).not.toContain(`PATCH ${REPO}/pulls/12`);
  }),
);

it.live("changes nothing that is otherwise by now than who wants to has seen", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/pulls/12`]: { ...pull, title: "Fix login", body: "One\r\ntwo" },
      [`PATCH ${REPO}/pulls/12`]: pull,
      [`GET ${REPO}/issues/3`]: { ...pull, title: "Tides", body: null },
    });
    const at = { ...APP, number: 12 };
    for (const was of [{ body: "One" }, { title: "Fix" }, { commit: "abd" }]) {
      const problem = yield* Effect.flip(adapter.code.update(at, { state: "closed", was }));
      expect(problem).toMatchObject({ reason: { _tag: "Changed" } });
    }
    expect(yield* Effect.flip(adapter.code.rerun(at, undefined, { commit: "abd" }))).toMatchObject({
      reason: { _tag: "Changed" },
    });
    const issue = adapter.issues.update({ ...APP, number: 3 }, { body: "High", was: { body: "Low" } });
    expect(yield* Effect.flip(issue)).toMatchObject({ reason: { _tag: "Changed" } });
    expect(writesIn(asked)).toEqual([]);
    // A line break is the same however a host writes it.
    yield* adapter.code.update(at, { body: "Three", was: { title: "Fix login", body: "One\ntwo", commit: "abc" } });
    expect(writesIn(asked)).toEqual([["PATCH /pulls/12", { body: "Three" }]]);
  }),
);

it.live("offers branches by how they begin, and people by any part of their login", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      [`GET ${REPO}/git/matching-refs/heads%2Ffeature%2Ft`]: [
        { ref: "refs/heads/feature/tides", node_id: "", url: "", object: { type: "commit", sha: "abc", url: "" } },
      ],
      [`GET ${REPO}/assignees`]: [user("ann"), user("Hannah"), user("bob")],
    });
    expect(yield* adapter.code.branches(APP, "feature/t")).toEqual(["feature/tides"]);
    expect((yield* adapter.candidates(APP, "ann")).map(({ login }) => login)).toEqual(["ann", "Hannah"]);
  }),
);

it.live("settles a thread by the ID that only GraphQL has for its first comment", () =>
  Effect.gen(function* () {
    const graphql = "POST api.github.com/graphql";
    // One table answers both: which threads there are, and that one was settled.
    const data = { ...answers[graphql].data, resolveReviewThread: { clientMutationId: null } };
    const { adapter, asked } = adapterFor({ ...answers, [graphql]: { data } });
    const at = { ...APP, number: 12 };
    yield* adapter.code.resolve(at, { discussion: "2", isResolved: true });
    expect(asked.at(-1)?.body).toContain("resolveReviewThread");
    expect(asked.at(-1)?.body).toContain("PRRT_2");
    const problem = yield* Effect.flip(adapter.code.resolve(at, { discussion: "77", isResolved: true }));
    expect(problem.reason._tag).toBe("Missing");
  }),
);

// GitHub gives no time with a secondary limit, and only its words tell it from what a token may not read.
it.live.each([
  ["You have exceeded a secondary rate limit. Please wait a few minutes before you try again.", true],
  ["API rate limit exceeded for user ID 1.", true],
  ["Resource not accessible by personal access token", false],
] as const)("asks no more for a while where GraphQL is refused with “%s”: %s", ([message, isLimit]) =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({ ...answers, "POST api.github.com/graphql": reply(403, { message }) });
    const waits: Array<number> = [];
    const from = yield* Clock.currentTimeMillis;
    const read = yield* adapter.code
      .pull({ ...APP, number: 12 })
      .pipe(Effect.provideService(Exhausted, (until) => Effect.sync(() => void waits.push(until - from))));
    expect(waits.map((wait) => Math.round(wait / 60_000))).toEqual(isLimit ? [1] : []);
    // All else of the pull request is there.
    expect(read.entries).toHaveLength(5);
  }),
);

const COMMIT = "73a1f85a7c0de0000000000000000000000000ff";
const aCommit = (more: object = {}) => ({
  sha: COMMIT,
  html_url: `https://github.com/acme/app/commit/${COMMIT}`,
  commit: {
    message: "Fix login\n\nIt was broken.",
    author: { name: "Ann Lee", email: "ann@acme.dev", date: "2026-01-01T10:00:00Z" },
    committer: { name: "GitHub", email: "noreply@github.com", date: "2026-01-02T10:00:00Z" },
  },
  author: user("ann"),
  committer: null,
  parents: [],
  stats: { additions: 3, deletions: 1, total: 4 },
  files: [
    {
      filename: "b.ts",
      previous_filename: "a.ts",
      status: "renamed",
      additions: 3,
      deletions: 1,
      patch: "@@ -1 +1 @@",
    },
    { filename: "logo.png", status: "added", additions: 0, deletions: 0 },
  ],
  ...more,
});

it.live("reads a commit by a short ID, with its message, author and files", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({ [`GET ${REPO}/commits/73a1f85`]: aCommit() });
    expect(yield* adapter.code.commit({ ...APP, commit: "73a1f85" })).toEqual({
      id: COMMIT,
      url: `https://github.com/acme/app/commit/${COMMIT}`,
      title: "Fix login",
      body: "It was broken.",
      author: {
        login: "ann",
        name: null,
        avatarUrl: "https://avatars/ann",
        isBot: false,
        known: { id: String(idOf("ann")), isBot: false },
      },
      at: Date.parse("2026-01-02T10:00:00Z"),
      added: 3,
      removed: 1,
      files: [
        { path: "b.ts", from: "a.ts", kind: "Renamed", added: 3, removed: 1, patch: "@@ -1 +1 @@" },
        { path: "logo.png", from: null, kind: "Added", added: 0, removed: 0, patch: null },
      ],
      isCut: false,
    });
    expect(asked).toHaveLength(1);
  }),
);

it.live("calls an author without an account as git does, and says when there are more files", () =>
  Effect.gen(function* () {
    const files = Array.from({ length: 300 }, (_, index) => ({
      filename: `${index}.ts`,
      status: "modified",
      additions: 1,
      deletions: 0,
    }));
    const { adapter } = adapterFor({ [`GET ${REPO}/commits/73a1f85`]: aCommit({ author: null, files }) });
    const read = yield* adapter.code.commit({ ...APP, commit: "73a1f85" });
    expect(read.author).toEqual({ login: "Ann Lee", name: null, avatarUrl: null, isBot: false });
    expect([read.files.length, read.isCut]).toEqual([300, true]);
    const missing = yield* Effect.flip(adapter.code.commit({ ...APP, commit: "0000000" }));
    expect(missing.reason._tag).toBe("Missing");
  }),
);

it.live("reads all checks, as one further back may have failed", () =>
  Effect.gen(function* () {
    const passed = Array.from({ length: 100 }, (_, index) => run({ id: 100 + index }));
    const { adapter } = adapterFor({
      ...answers,
      [`GET ${REPO}/commits/abc/check-runs`]: (url: URL) =>
        url.searchParams.get("page") === "2"
          ? { total_count: 101, check_runs: [run({ id: 300, conclusion: "failure" })] }
          : reply(
              200,
              { total_count: 101, check_runs: passed },
              { link: `<https://${REPO}/commits/abc/check-runs?per_page=100&page=2>; rel="next"` },
            ),
      [`GET ${REPO}/commits/abc/status`]: { state: "success", statuses: [] },
    });
    const { checks } = yield* adapter.code.pull({ ...APP, number: 12 });
    expect(checks).toHaveLength(101);
    expect(checkedOf(checks)).toBe("failing");
  }),
);

const inRun = (id: number, of: number, conclusion: string, more: object = {}) =>
  run({ id, conclusion, html_url: `https://github.com/acme/app/actions/runs/${of}/job/${id}`, ...more });
const began = (id: number, workflow: number, more: object = {}) => ({
  id,
  workflow_id: workflow,
  event: "pull_request",
  head_branch: "fix-login",
  ...more,
});
const readingChecks = (checks: ReadonlyArray<object>, runs: unknown) => {
  const { adapter, asked } = adapterFor({
    ...answers,
    [`GET ${REPO}/commits/abc/check-runs`]: { total_count: checks.length, check_runs: checks },
    [`GET ${REPO}/commits/abc/status`]: { state: "success", statuses: [] },
    [`GET ${REPO}/actions/runs`]: runs,
  });
  return Effect.map(adapter.code.pull({ ...APP, number: 12 }), ({ checks: read }) => ({
    ids: read.map(({ id }) => id),
    runs: read.map((check: Check) => check.run),
    checked: checkedOf(read),
    query: asked.find(({ route }) => route.endsWith("/actions/runs"))?.query,
  }));
};

it.live(
  "counts only the last run of a check that another run took the place of, and those of other workflows too",
  () =>
    Effect.gen(function* () {
      const replaced = [inRun(22, 2, "success"), inRun(11, 1, "cancelled")];

      const same = yield* readingChecks(replaced, { total_count: 2, workflow_runs: [began(2, 5), began(1, 5)] });
      expect(same).toMatchObject({ ids: ["22"], runs: [2], checked: "passing", query: { head_sha: "abc" } });

      const failing = { ids: ["22", "11"], runs: [2, 1], checked: "failing" };
      for (const other of [began(1, 6), began(1, 5, { event: "push" }), began(1, 5, { head_branch: "main" })]) {
        expect(yield* readingChecks(replaced, { total_count: 2, workflow_runs: [began(2, 5), other] })).toMatchObject(
          failing,
        );
      }
      // One that may not see runs is told of all.
      expect(yield* readingChecks(replaced, reply(403, { message: "Resource not accessible" }))).toMatchObject(failing);

      const ofAnother = inRun(23, 0, "failure", { html_url: "https://ci.example/23" });
      const both = yield* readingChecks([...replaced, ofAnother], {
        total_count: 2,
        workflow_runs: [began(2, 5), began(1, 5)],
      });
      expect(both).toMatchObject({ ids: ["22", "23"], checked: "failing" });

      const twins = yield* readingChecks([...replaced, inRun(21, 2, "failure")], {
        total_count: 2,
        workflow_runs: [began(2, 5), began(1, 5)],
      });
      expect(twins).toMatchObject({ ids: ["22", "21"], checked: "failing" });
    }),
);

it.live("takes a name with more parts for no repository, and not for the one that it begins with", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({ [`GET ${REPO}`]: { permissions: { push: true }, archived: false } });
    const problem = yield* Effect.flip(adapter.access({ ...HOST, repository: "acme/app/extra" }));
    expect(problem.reason._tag).toBe("Missing");
  }),
);

it.live("reads the very file that changes are of, or the one that is there with a commit", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/git/blobs/b10b`]: "\uFEFFone\r\n",
      [`GET ${REPO}/contents/src/a%20b.ts`]: "two",
      [`GET ${REPO}/contents/logo.txt`]: "\0PNG",
      [`GET ${REPO}/contents/long.ts`]: "é".repeat(300 * 1024),
      [`GET ${REPO}/contents/busy.ts`]: reply(429, "", { "retry-after": "90" }),
    });
    const at = { ...APP, commit: "73a1f85", path: "src/a b.ts" };
    expect(yield* adapter.code.file({ ...at, blob: "b10b" })).toEqual({ _tag: "Text", text: "\uFEFFone\r\n" });
    expect(yield* adapter.code.file(at)).toEqual({ _tag: "Text", text: "two" });
    expect(asked[1]).toMatchObject({ query: { ref: "73a1f85" }, authorization: "Bearer secret-token" });
    expect(yield* adapter.code.file({ ...at, path: "logo.txt" })).toEqual({ _tag: "Other", why: "noText" });
    expect(yield* adapter.code.file({ ...at, path: "long.ts" })).toEqual({ _tag: "Other", why: "large" });
    expect(yield* Effect.flip(adapter.code.file({ ...at, path: "gone.ts" }))).toMatchObject({
      reason: { _tag: "Missing" },
    });
    expect(yield* Effect.flip(adapter.code.file({ ...at, path: "busy.ts" }))).toMatchObject({
      reason: { _tag: "Busy" },
    });
  }),
);

it.live("says of each file which commit has it, whichever was the last one as somebody looked", () =>
  Effect.gen(function* () {
    const listed = {
      [`GET ${REPO}/pulls/12/files`]: ["added", "removed"].map((status, index) => ({
        filename: "a b.ts",
        status,
        additions: 0,
        deletions: 0,
        sha: `b10b${index}`,
        contents_url: `https://${REPO}/contents/a%20b.ts?ref=c0ffee${index}`,
      })),
      [`GET ${REPO}/pulls/12`]: { ...pull, base: { ...pull.base, sha: "main" } },
    };
    const { adapter } = adapterFor({
      ...listed,
      [`GET ${REPO}/compare/main...${pull.head.sha}`]: { merge_base_commit: { sha: "f02c" } },
    });
    expect(yield* adapter.code.files({ ...APP, number: 12 })).toMatchObject([
      { commit: "c0ffee0", blob: "b10b0", before: "f02c" },
      { commit: "c0ffee1", blob: "b10b1", before: "f02c" },
    ]);
    // A token can be for pull requests alone.
    const closed = adapterFor({ ...listed, [`GET ${REPO}/compare/main...${pull.head.sha}`]: reply(403, {}) });
    const files = yield* closed.adapter.code.files({ ...APP, number: 12 });
    expect(files.map(({ commit, before }) => [commit, before])).toEqual([
      ["c0ffee0", undefined],
      ["c0ffee1", undefined],
    ]);
  }),
);

it.live("reads pushes as groups of commits on the fork, only up to the head of the pull request", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      [`GET ${REPO}/pulls/12`]: {
        ...pull,
        base: { ...pull.base, sha: "main" },
        head: { ...pull.head, repo: { full_name: "ann/app" } },
      },
      [`GET ${REPO}/compare/main...aaa`]: { merge_base_commit: { sha: "base" } },
      "GET api.github.com/repos/ann/app/activity": (url: URL) =>
        url.searchParams.get("ref") === "refs/heads/fix-login"
          ? [
              { activity_type: "push", before: "abc", after: "def", timestamp: "2026-01-03T00:00:00Z" },
              { activity_type: "force_push", before: "bbb", after: "abc", timestamp: pull.updated_at },
              { activity_type: "pr_merge", before: "aab", after: "bbb", timestamp: pull.created_at },
              { activity_type: "merge_queue_merge", before: "aac", after: "aab", timestamp: pull.created_at },
              { activity_type: "push", before: "aaa", after: "aac", timestamp: pull.created_at },
              { activity_type: "branch_creation", before: "0".repeat(40), after: "aaa", timestamp: pull.created_at },
              { activity_type: "push", before: "old", after: "aaa", timestamp: pull.created_at },
            ]
          : [],
    });

    expect(yield* adapter.code.pushes({ ...APP, number: 12 })).toMatchObject([
      { before: "base", after: "aaa", at: Date.parse(pull.created_at), title: "Original version" },
      { before: "aaa", after: "aac", at: Date.parse(pull.created_at) },
      { before: "aac", after: "aab", title: "Merge" },
      { before: "aab", after: "bbb", title: "Merge" },
      { before: "bbb", after: "abc", at: Date.parse(pull.updated_at), title: "Force push" },
    ]);
  }),
);

it.live("keeps the previous head from the timeline when only the new commits are left", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      [`GET ${REPO}/pulls/12`]: {
        ...pull,
        base: { ...pull.base, sha: "main" },
        head: { ...pull.head, repo: { full_name: "acme/app" } },
      },
      [`GET ${REPO}/compare/main...old`]: { merge_base_commit: { sha: "base" } },
      [`GET ${REPO}/pulls/12/commits`]: [
        aCommit({ sha: "bbb", parents: [{ sha: "base" }] }),
        aCommit({ sha: "abc", parents: [{ sha: "bbb" }] }),
      ],
      "POST api.github.com/graphql": {
        data: {
          repository: {
            pullRequest: {
              timelineItems: {
                nodes: [{ beforeCommit: { oid: "old" }, afterCommit: { oid: "bbb" }, createdAt: pull.created_at }],
              },
            },
          },
        },
      },
    });

    expect(yield* adapter.code.pushes({ ...APP, number: 12 })).toEqual([
      { before: "base", after: "old", at: Date.parse(pull.created_at), title: "Original version" },
      { before: "old", after: "bbb", at: Date.parse(pull.created_at), title: "Force push" },
      { before: "bbb", after: "abc", at: Date.parse(pull.updated_at), title: "Commit: Fix login" },
    ]);
  }),
);

it.live("reads deletions at the beginning of a range, not at the current head", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      [`GET ${REPO}/compare/aaa...bbb`]: {
        merge_base_commit: { sha: "aaa" },
        files: [{ filename: "old.ts", status: "removed", additions: 0, deletions: 1, patch: HUNK }],
      },
    });

    expect(yield* adapter.code.compare({ ...APP, number: 12 }, { before: "aaa", after: "bbb" })).toMatchObject({
      files: [{ path: "old.ts", kind: "Deleted", commit: "aaa", patch: HUNK }],
      isCut: false,
    });
  }),
);

const blob = (path: string, sha: string) => ({ path, sha, type: "blob", mode: "100644" });

it.live("compares both tips after a force push, including files that only the old tip added", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      [`GET ${REPO}/compare/aaa...bbb`]: { merge_base_commit: { sha: "base" }, files: [] },
      [`GET ${REPO}/git/trees/aaa`]: {
        tree: [blob("a", "one"), blob("b", "gone"), blob("c", "same")],
        truncated: false,
      },
      [`GET ${REPO}/git/trees/bbb`]: { tree: [blob("a", "two"), blob("c", "same")], truncated: false },
      [`GET ${REPO}/git/blobs/one`]: "one\n",
      [`GET ${REPO}/git/blobs/two`]: "two\n",
      [`GET ${REPO}/git/blobs/gone`]: "gone\n",
    });

    expect(yield* adapter.code.compare({ ...APP, number: 12 }, { before: "aaa", after: "bbb" })).toMatchObject({
      files: [
        {
          path: "a",
          kind: "Modified",
          commit: "bbb",
          added: 1,
          removed: 1,
          patch: expect.stringContaining("-one\n+two"),
        },
        { path: "b", kind: "Deleted", commit: "aaa", added: 0, removed: 1, patch: expect.stringContaining("-gone") },
      ],
      isCut: false,
    });
  }),
);

const job = (conclusion: string) => ({ id: 7, name: "test", status: "completed", conclusion, steps: [] });

it.live("says why it did not get the output of a job", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      [`GET ${REPO}/actions/jobs/7`]: job("failure"),
      [`GET ${REPO}/actions/jobs/8`]: job("failure"),
      [`GET ${REPO}/actions/jobs/7/logs`]: reply(429, "", { "retry-after": "90" }),
      [`GET ${REPO}/actions/jobs/8/logs`]: reply(410),
    });
    const problemOf = (check: string) => Effect.flip(adapter.code.checkLog(APP, check, { room: 1000 }));
    expect(yield* problemOf("7")).toMatchObject({ reason: { _tag: "Busy" }, wait: 90_000 });
    expect(yield* problemOf("8")).toMatchObject({ reason: { _tag: "Missing" } });
  }),
);

it.live("reads the output of a job, and asks nobody for that of a check that has none", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/actions/jobs/7`]: job("success"),
      [`GET ${REPO}/actions/jobs/7/logs`]: "all is well",
    });
    const read = yield* adapter.code.checkLog(APP, "7", { room: 1000 });
    expect(read.lines).toEqual([{ at: 1, text: "all is well" }]);
    const before = asked.length;
    const missing = yield* Effect.flip(adapter.code.checkLog(APP, "ci/deploy", { room: 1000 }));
    expect(missing.reason._tag).toBe("Missing");
    expect(asked).toHaveLength(before);
  }),
);

it.live("shows where a job failed, and the end of one that passed although a step of it did not", () =>
  Effect.gen(function* () {
    const at = "2026-12-29T19:02:09.7823961Z ";
    const log = [
      `${at}\u001B[31mit broke\u001B[0m`,
      `${at}##[error]Process completed with exit code 1.`,
      ...Array.from({ length: 100 }, () => `${at} FATAL:  role "root" does not exist`),
    ].join("\r\n");
    const reading = (conclusion: string) =>
      adapterFor({
        [`GET ${REPO}/actions/jobs/7`]: job(conclusion),
        [`GET ${REPO}/actions/jobs/7/logs`]: log,
      }).adapter.code.checkLog(APP, "7", { room: 1000 });
    const failed = yield* reading("failure");
    expect(failed.shows).toBe("failure");
    expect(failed.lines.slice(0, 2)).toEqual([
      { at: 1, text: `${at}it broke` },
      { at: 2, text: `${at}##[error]Process completed with exit code 1.` },
    ]);
    expect((yield* reading("success")).shows).toBe("end");
  }),
);

it.live("says what the token may do in a repository", () =>
  Effect.gen(function* () {
    const cases = [
      [{ permissions: { push: true, pull: true }, archived: false }, "write"],
      [{ permissions: { push: false, pull: true }, archived: false }, "read"],
      [{ permissions: { push: true, pull: true }, archived: true }, "read"],
    ] as const;
    for (const [answer, access] of cases) {
      const { adapter } = adapterFor({ [`GET ${REPO}`]: answer });
      expect(yield* adapter.access(APP)).toBe(access);
    }
    expect((yield* Effect.flip(adapterFor({}).adapter.access(APP))).reason._tag).toBe("Missing");
  }),
);

it.live("opens a pull request into the main branch unless it is told another", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}`]: { default_branch: "trunk" },
      [`POST ${REPO}/pulls`]: reply(201, pull),
    });
    const opened = yield* adapter.code.openPull(APP, {
      title: "Fix login",
      body: "",
      head: "fix-login",
      base: undefined,
      isDraft: true,
      isStacked: true,
    });
    expect(opened).toEqual({ number: 12, url: "https://github.com/acme/app/pull/12" });
    expect(JSON.parse(asked.at(-1)?.body ?? "")).toMatchObject({ head: "fix-login", base: "trunk", draft: true });
  }),
);

it.live("answers a discussion about code in it, and anything else below", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`POST ${REPO}/pulls/12/comments/2/replies`]: reply(201, said(4, {})),
      [`POST ${REPO}/issues/12/comments`]: reply(201, said(5, {})),
    });
    const at = { ...APP, number: 12, kind: "pull" as const };
    const inCode = yield* adapter.say(at, { body: "Done", discussion: "2" });
    const comment = yield* adapter.say(at, { body: "Hello", discussion: undefined });
    expect(asked.map(({ body }) => JSON.parse(body))).toEqual([{ body: "Done" }, { body: "Hello" }]);
    // By the same names as when they are read.
    expect([inCode.id, comment.id]).toEqual(["code:4", "comment:5"]);
  }),
);

it.live("begins a discussion about one line, about several of both codes, or about a file", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({ [`POST ${REPO}/pulls/12/comments`]: reply(201, said(6, {})) });
    const at = { ...APP, number: 12, kind: "pull" as const };
    const removed = { side: "old", number: 4, before: null } as const;
    const kept = { side: "new", number: 6, before: 5 } as const;
    const file = { commit: "abc", path: "seasons.ts", from: null };
    const place = { ...file, _tag: "Lines" } as const;
    const { id } = yield* adapter.code.discuss(at, { body: "Why?", code: { ...place, first: kept, last: kept } });
    yield* adapter.code.discuss(at, { body: "Both", code: { ...place, first: removed, last: kept } });
    yield* adapter.code.discuss(at, { body: "Split it", code: { ...file, _tag: "File" } });
    const about = { commit_id: "abc", path: "seasons.ts", line: 6, side: "RIGHT" };
    expect(asked.map(({ body }) => JSON.parse(body))).toEqual([
      { ...about, body: "Why?" },
      { ...about, body: "Both", start_line: 4, start_side: "LEFT" },
      { commit_id: "abc", path: "seasons.ts", subject_type: "file", body: "Split it" },
    ]);
    // An answer to it is one to the discussion.
    expect(id).toBe("code:6");
  }),
);

const SQUASH = { method: "squash", commit: "abc" } as const;
const MERGE = `PUT ${REPO}/pulls/12/merge-async`;
const GOING_ON = {
  status: "pending",
  details: {
    message: "Merging",
    uuid: "u1",
    merge_method: "squash",
    merge_action: "default",
    expected_head_sha: "abc",
  },
};

/** What comes of a merge that GitHub answers so. */
const mergeAnswered = (answer: unknown) =>
  adapterFor({ [MERGE]: answer }).adapter.code.merge({ ...APP, number: 12 }, SQUASH);
const refusedWith = (message: string) =>
  Effect.map(Effect.flip(mergeAnswered(reply(403, { message }))), (problem) => problem.message);
it.live("merges the commit that was seen, and waits for what comes of it", () =>
  Effect.gen(function* () {
    const done = { status: "merged", details: { message: "Merged", sha: "def" } };
    let looks = 0;
    // Also where somebody has begun it already.
    for (const begun of [reply(202, GOING_ON), reply(409, GOING_ON)]) {
      looks = 0;
      const { adapter, asked } = adapterFor({
        [MERGE]: begun,
        [`GET ${REPO}/pulls/12/merge-async/u1`]: () => ((looks += 1) === 1 ? GOING_ON : done),
      });
      expect(yield* adapter.code.merge({ ...APP, number: 12 }, SQUASH)).toBe("merged");
      expect(asked[0]?.json).toEqual({ merge_method: "squash", sha: "abc" });
      expect(looks).toBe(2);
    }
  }),
);

it.live("does not call merged what is only in a queue, and says why something was not merged", () =>
  Effect.gen(function* () {
    expect(yield* mergeAnswered({ status: "enqueued", details: { message: "Added to the merge queue" } })).toBe(
      "queued",
    );
    const failed = { status: "failed", details: { message: "Pull request #11 is a draft" } };
    for (const answer of [failed, reply(400, failed)]) {
      expect(yield* Effect.flip(mergeAnswered(answer))).toMatchObject({
        reason: { _tag: "Refused" },
        message: "GitHub did not merge it: Pull request #11 is a draft",
      });
    }
  }),
);

it.live("merges in the older way on a server that has no other", () =>
  Effect.gen(function* () {
    const older = "PUT git.acme.dev/api/v3/repos/acme/app/pulls/12/merge";
    const { adapter, asked } = adapterFor({ [older]: { sha: "def", merged: true, message: "Merged" } });
    const at = { ...APP, address: "https://git.acme.dev", number: 12 };
    expect(yield* adapter.code.merge(at, SQUASH)).toBe("merged");
    expect(asked.at(-1)).toMatchObject({ route: older, json: { merge_method: "squash", sha: "abc" } });
  }),
);

const STACKS = `${REPO}/stacks`;
const INTO_MAIN = { ref: "main", sha: "0" };
/** A stack of these from the lowest up, of which #9 is merged. */
const stackOf = (...numbers: ReadonlyArray<number>) => ({
  id: 900,
  number: 3,
  base: INTO_MAIN,
  open: true,
  created_at: "2026-01-01T10:00:00Z",
  pull_requests: numbers.map((number) => ({
    number,
    title: `Part ${number}`,
    html_url: `https://github.com/acme/app/pull/${number}`,
    state: number === 9 ? "closed" : "open",
    draft: number === 13,
    merged_at: number === 9 ? "2026-01-01T10:00:00Z" : null,
    head: { ref: `part-${number}`, sha: "1" },
    base: INTO_MAIN,
    user: user("ann"),
  })),
});
const stacked = {
  ...pull,
  base: { ...pull.base, ref: "part-11" },
  stack: { base: INTO_MAIN, number: 3, size: 4, position: 3 },
};

it.live("reads the whole stack that one is in, with how its checks are", () =>
  Effect.gen(function* () {
    const edges = [
      { node: { pullRequest: { number: 11, statusCheckRollup: { state: "FAILURE" } } } },
      { node: { pullRequest: { number: 12, statusCheckRollup: null } } },
    ];
    const graphql = "POST api.github.com/graphql";
    const { repository } = answers[graphql].data;
    const data = { repository: { pullRequest: { ...repository.pullRequest, stack: { entries: { edges } } } } };
    const { adapter } = adapterFor({
      ...answers,
      [`GET ${REPO}/pulls/12`]: stacked,
      [`GET ${STACKS}/3`]: stackOf(9, 11, 12, 13),
      [graphql]: { data },
    });
    const { stack } = yield* adapter.code.pull({ ...APP, number: 12 });
    expect(stack).toEqual({
      id: 3,
      position: 3,
      size: 4,
      base: "main",
      layers: [
        { number: 9, title: "Part 9", state: "merged", head: "part-9", checked: null },
        { number: 11, title: "Part 11", state: "open", head: "part-11", checked: "failing" },
        { number: 12, title: "Part 12", state: "open", head: "part-12", checked: null },
        { number: 13, title: "Part 13", state: "draft", head: "part-13", checked: null },
      ],
    });
    expect(mergedWith(12, stack)).toEqual([11]);
  }),
);

const PART = { title: "Fix login", body: "", head: "fix-login", base: "part-11", isDraft: false, isStacked: true };
const below = { ...pull, number: 11, head: { ref: "part-11", sha: "1" } };

it.live("stacks one on the pull request whose branch it goes into, or on its stack", () =>
  Effect.gen(function* () {
    const openPull = (one: object, part: object = {}) => {
      const { adapter, asked } = adapterFor({
        [`POST ${REPO}/pulls`]: reply(201, pull),
        [`GET ${REPO}/pulls`]: [one],
        [`POST ${STACKS}`]: reply(201, stackOf(11, 12)),
        [`POST ${STACKS}/3/add`]: stackOf(9, 11, 12),
      });
      return Effect.map(adapter.code.openPull(APP, { ...PART, ...part }), (opened) => ({
        opened,
        put: asked.filter(({ route }) => route.includes("POST") && route.includes("/stacks")),
      }));
    };
    const two = yield* openPull(below);
    expect(two.opened).toMatchObject({ number: 12, stack: { id: 3, position: 2, size: 2 } });
    expect(two.put).toMatchObject([{ route: `POST ${STACKS}`, json: { pull_requests: [11, 12] } }]);
    const more = yield* openPull({ ...below, stack: { base: INTO_MAIN, number: 3, size: 2, position: 2 } });
    expect(more.opened).toMatchObject({ stack: { position: 3, size: 3 } });
    expect(more.put).toMatchObject([{ route: `POST ${STACKS}/3/add`, json: { pull_requests: [12] } }]);
    expect((yield* openPull(below, { isStacked: false })).put).toEqual([]);
  }),
);

/** What comes of opening one where GitHub answers the wish for a stack so. */
const stackAnswered = (answer: unknown) =>
  adapterFor({
    [`POST ${REPO}/pulls`]: reply(201, pull),
    [`GET ${REPO}/pulls`]: [below],
    [`POST ${STACKS}`]: answer,
  }).adapter.code.openPull(APP, PART);

it.live("keeps what was opened where it cannot be stacked, and says why", () =>
  Effect.gen(function* () {
    const refused = yield* stackAnswered(reply(422, { message: "Pull request #11 is from a fork" }));
    expect(refused).toMatchObject({ number: 12, refused: [expect.stringContaining("#11 is from a fork")] });
    // A GitHub without stacks.
    const without = yield* stackAnswered(reply(404, { message: "Not Found" }));
    expect(without.number).toBe(12);
    expect(without.refused).toBeUndefined();
  }),
);

it.live("puts one that is there onto another, and takes its stack apart", () =>
  Effect.gen(function* () {
    const at = { ...APP, number: 12 };
    const alone = { ...pull, base: { ...pull.base, ref: "part-11" } };
    const onto = adapterFor({
      [`GET ${REPO}/pulls/12`]: alone,
      [`GET ${REPO}/pulls`]: [below],
      [`POST ${STACKS}`]: reply(201, stackOf(11, 12)),
    });
    yield* onto.adapter.code.update(at, { isStacked: true });
    expect(onto.asked.map(({ route }) => route)).toContain(`POST ${STACKS}`);
    const apart = adapterFor({
      [`GET ${REPO}/pulls/12`]: stacked,
      [`POST ${STACKS}/3/unstack`]: reply(204, null),
    });
    yield* apart.adapter.code.update(at, { isStacked: false });
    expect(apart.asked.map(({ route }) => route)).toContain(`POST ${STACKS}/3/unstack`);
    const nothing = adapterFor({ [`GET ${REPO}/pulls/12`]: pull, [`GET ${REPO}/pulls`]: [] });
    expect((yield* Effect.flip(nothing.adapter.code.update(at, { isStacked: true }))).message).toContain(
      "main is not the branch of an open pull request",
    );
  }),
);

it.live("blames the token only for what GitHub says is about it", () =>
  Effect.gen(function* () {
    expect(yield* refusedWith("Resource not accessible by personal access token")).toBe(
      "GitHub doesn't allow this token to do that: Resource not accessible by personal access token",
    );
    expect(yield* refusedWith("Repository was archived so is read-only.")).toBe(
      "GitHub refused: Repository was archived so is read-only.",
    );
  }),
);

it.live("says what went wrong in kinds that can be acted on, and never the token", () =>
  Effect.gen(function* () {
    const cases: ReadonlyArray<[Reply, ForgeProblem["reason"]["_tag"]]> = [
      [reply(401, { message: "Bad credentials" }), "SignIn"],
      [reply(403, { message: "Resource not accessible" }), "Forbidden"],
      [reply(404, { message: "Not Found" }), "Missing"],
      [reply(422, { message: "Validation Failed" }), "Refused"],
      [reply(405, { message: "Pull Request is not mergeable" }), "Refused"],
    ];
    for (const [answer, reason] of cases) {
      const { adapter } = adapterFor({ [MERGE]: answer });
      const problem = yield* Effect.flip(adapter.code.merge({ ...APP, number: 12 }, SQUASH));
      expect(problem).toBeInstanceOf(ForgeProblem);
      expect(problem.reason._tag).toBe(reason);
      expect(problem.message).not.toContain("secret-token");
    }
  }),
);

it("finds the API of github.com, of hosts of its own, and of servers of one's own", () => {
  expect(apiOf("https://github.com")).toBe("https://api.github.com");
  expect(apiOf("https://acme.ghe.com")).toBe("https://api.acme.ghe.com");
  expect(apiOf("https://git.acme.dev")).toBe("https://git.acme.dev/api/v3");
});

it("reads the addresses of its pages", () => {
  const { pages } = adapterFor({}).adapter.forge;
  const [aPull, anIssue] = [
    { repository: "acme/app", kind: "pull", number: 12, isOfChanges: false },
    { repository: "acme/app", kind: "issue", number: 3, isOfChanges: false },
  ];
  for (const [path, item] of [
    ["/acme/app/pull/12", aPull],
    ["/acme/app/pull/12/", aPull],
    ["/acme/app/pull/12/files", { ...aPull, isOfChanges: true }],
    ["/acme/app/pull/12/changes/a1b2c3", { ...aPull, isOfChanges: true }],
    ["/acme/app/pull/12/commits/a1b2c3", aPull],
    ["/acme/app/pull/12/checks", aPull],
    ["/acme/app/issues/3", anIssue],
    ["/acme/app/pulls", undefined],
    ["/acme/app/pull/12b", undefined],
    ["/acme/app/issues/new", undefined],
    ["/acme/app/commit/123456", undefined],
    ["/acme/app/actions/runs/123", undefined],
    ["/acme/app/blob/main/pull/12", undefined],
    ["/pull/12", undefined],
  ] as const) {
    expect([path, itemOn(pages, path)]).toEqual([path, item]);
  }
});

it("reads the addresses of commits, also of those in a pull request", () => {
  const { commits = [] } = adapterFor({}).adapter.forge;
  const commit = { repository: "acme/app", commit: "73a1f85a7", pull: undefined };
  for (const [path, found] of [
    ["/acme/app/commit/73a1f85a7", commit],
    ["/acme/app/commit/73a1f85a7/", commit],
    [`/acme/app/commit/${COMMIT}`, { ...commit, commit: COMMIT }],
    ["/acme/app/pull/361/commits/73a1f85a7", { ...commit, pull: 361 }],
    ["/acme/app/commit/main", undefined],
    ["/acme/app/commit/73a1", undefined],
    ["/acme/app/commit/73a1f85a7.patch", undefined],
    ["/acme/app/commits/73a1f85a7", undefined],
    ["/acme/app/pull/361/commits", undefined],
    ["/acme/app/tree/73a1f85a7", undefined],
    ["/commit/73a1f85a7", undefined],
  ] as const) {
    expect([path, commitOn(commits, path)]).toEqual([path, found]);
  }
});

const LOST = reply(502, { message: "Bad gateway" });

it.live("writes once, also when the answer is lost", () =>
  Effect.gen(function* () {
    const at = { ...APP, number: 12, kind: "pull" as const };
    const opened = {
      title: "Fix login",
      body: "",
      head: "fix-login",
      base: undefined,
      isDraft: false,
      isStacked: true,
    };
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}`]: { default_branch: "trunk" },
      [`POST ${REPO}/issues/12/comments`]: LOST,
      [`POST ${REPO}/pulls/12/comments/2/replies`]: LOST,
      [`POST ${REPO}/pulls`]: LOST,
      [MERGE]: LOST,
    });
    const writes = [
      adapter.say(at, { body: "Hello", discussion: undefined }),
      adapter.say(at, { body: "Done", discussion: "2" }),
      adapter.code.openPull(APP, opened),
      adapter.code.merge(at, SQUASH),
    ];
    for (const write of writes) {
      const problem = yield* Effect.flip<unknown, ForgeProblem, never>(write);
      expect(problem.reason._tag).toBe("Unavailable");
    }
    expect(asked.map(({ route }) => route).filter((route) => !route.startsWith("GET"))).toEqual([
      `POST ${REPO}/issues/12/comments`,
      `POST ${REPO}/pulls/12/comments/2/replies`,
      `POST ${REPO}/pulls`,
      MERGE,
    ]);
  }),
);

it.live("asks again for what it only reads, but not a host that was asked too much", () =>
  Effect.gen(function* () {
    const reading = adapterFor({ [`GET ${REPO}`]: LOST });
    yield* Effect.flip(reading.adapter.access(APP));
    expect(reading.asked.length).toBeGreaterThan(1);
    const busy = adapterFor({
      [`GET ${REPO}`]: reply(429, { message: "Too many requests" }, { "retry-after": "60" }),
    });
    const problem = yield* Effect.flip(busy.adapter.access(APP));
    expect(problem).toMatchObject({ reason: { _tag: "Busy" }, wait: 60_000 });
    expect(busy.asked).toHaveLength(1);
  }),
);

it.live("finds people by the ID that stays, and says of each whether it is a bot", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET api.github.com/user/114": { ...user("robot[bot]", "Bot"), name: null },
      "GET api.github.com/search/users": { total_count: 1, incomplete_results: false, items: [user("ann")] },
    });
    expect(yield* adapter.people.lookUp(HOST, "114")).toMatchObject({
      id: "114",
      handle: "robot[bot]",
      isBot: true,
    });
    expect((yield* Effect.flip(adapter.people.lookUp(HOST, "1"))).reason._tag).toBe("Missing");
    const found = yield* adapter.people.search(HOST, "an");
    expect(found).toMatchObject([{ id: String(idOf("ann")), handle: "ann", isBot: false }]);
    // An organization is nobody.
    expect(asked.at(-1)?.query).toMatchObject({ q: "an type:user" });
  }),
);

it.live("searches no more once GitHub has had enough of that, and lets the account go on with the rest", () =>
  Effect.gen(function* () {
    const told: Array<number> = [];
    const { adapter, asked } = adapterFor({
      "GET api.github.com/search/users": () =>
        reply(
          200,
          { total_count: 0, incomplete_results: false, items: [] },
          {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-resource": "search",
            "x-ratelimit-reset": String(Math.ceil(Date.now() / 1000) + 60),
          },
        ),
    });
    const search = (host = HOST) =>
      adapter.people
        .search(host, "ann")
        .pipe(Effect.provideService(Exhausted, (until) => Effect.sync(() => told.push(until)).pipe(Effect.asVoid)));
    yield* search();
    // `Busy` would have the account rest.
    expect((yield* Effect.flip(search())).reason._tag).toBe("Unavailable");
    yield* search({ ...HOST, token: Redacted.make("another") });
    expect(told).toEqual([]);
    expect(asked).toHaveLength(2);
  }),
);

it("names people and apps by what GitHub listens to, and by the name alone who has no login", () => {
  const { write } = adapterFor({}).adapter.people;
  expect(write({ id: "97", handle: "ann" }, "Ann Lee")).toBe("@ann");
  expect(write({ id: "114", handle: "robot[bot]" }, "Robot")).toBe("@robot");
  expect(write({ id: "1" }, "Ann Lee")).toBe("Ann Lee");
});

/** What a search says of a pull request. */
const found = (number: number, login: string) => ({
  number,
  html_url: `https://github.com/acme/app/pull/${number}`,
  title: `Change ${number}`,
  user: user(login),
  draft: false,
  updated_at: "2026-01-02T10:00:00Z",
  repository_url: "https://api.github.com/repos/acme/app",
  labels: [],
});

it.live("lists what the person has to do with: what asks for a review, their own with how it stands, and others", () =>
  Effect.gen(function* () {
    const own = {
      number: 3,
      url: "https://github.com/acme/web/pull/3",
      title: "Mine",
      isDraft: false,
      updatedAt: "2026-01-03T10:00:00Z",
      headRefName: "mine",
      repository: { nameWithOwner: "acme/web" },
      mergeable: "MERGEABLE",
      mergeStateStatus: "BLOCKED",
      statusCheckRollup: { state: "FAILURE" },
      reviewDecision: "CHANGES_REQUESTED",
      labels: { edges: [{ node: { name: "bug", color: "ff0000" } }] },
    };
    // One without any check.
    const quiet = { ...own, number: 4, mergeStateStatus: "CLEAN", statusCheckRollup: null, reviewDecision: null };
    const { adapter, asked } = adapterFor({
      "GET api.github.com/search/issues": (url: URL) => {
        const isAsked = url.searchParams.get("q")?.includes("review-requested:@me") === true;
        return { total_count: 1, incomplete_results: !isAsked, items: [isAsked ? found(1, "bob") : found(2, "eve")] };
      },
      "POST api.github.com/graphql": {
        data: {
          viewer: { pullRequests: { edges: [{ node: own }, { node: quiet }] } },
          repository: {
            pullRequest: {
              stack: { number: 8, size: 2 },
              stackEntry: { position: 2 },
              statusCheckRollup: { state: "PENDING" },
              mergeable: "UNKNOWN",
              mergeStateStatus: "UNKNOWN",
            },
            pullRequest_2: {
              stack: null,
              stackEntry: null,
              statusCheckRollup: { state: "SUCCESS" },
              mergeable: "MERGEABLE",
              mergeStateStatus: "CLEAN",
            },
          },
          repository_0: {
            pullRequest: { stack: null, stackEntry: null, ...own },
            pullRequest_1: { stack: null, stackEntry: null, ...quiet },
          },
        },
      },
    });
    const { items: mine, isPartial } = yield* adapter.code.mine(HOST);
    // Its search for others was cut short.
    expect(isPartial).toBe(true);
    expect(mine.map(({ repository, number, why, head }) => [repository, number, why, head])).toEqual([
      ["acme/app", 1, "asked", null],
      ["acme/web", 3, "own", "mine"],
      ["acme/web", 4, "own", "mine"],
      ["acme/app", 2, "other", null],
    ]);
    // A single follow-up fills in the checks and stacks that search leaves out.
    expect(mine.map(({ checked, reviewed, merging }) => [checked, reviewed, merging])).toEqual([
      ["pending", undefined, "unknown"],
      ["failing", "changesRequested", "blocked"],
      [null, null, "possible"],
      ["passing", undefined, "possible"],
    ]);
    expect(mine[0]?.stack).toEqual({ id: 8, size: 2, position: 2 });
    expect(mine[1]?.labels).toEqual([{ name: "bug", color: "#ff0000" }]);
    expect(asked.flatMap(({ query }) => query["q"] ?? []).every((words) => words.includes("is:open"))).toBe(true);
  }),
);

it.live(
  "asks for none of them while GitHub has had enough of one kind of request, so that the account needs no rest",
  () =>
    Effect.gen(function* () {
      for (const spent of ["search", "graphql"]) {
        const answered = (body: object, resource: string) =>
          reply(200, body, {
            "x-ratelimit-remaining": resource === spent ? "0" : "9",
            "x-ratelimit-resource": resource,
            "x-ratelimit-reset": String(Math.ceil(Date.now() / 1000) + 60),
          });
        const { adapter, asked } = adapterFor({
          "GET api.github.com/search/issues": () =>
            answered({ total_count: 0, incomplete_results: false, items: [] }, "search"),
          "POST api.github.com/graphql": () =>
            answered({ data: { viewer: { pullRequests: { edges: [] } } } }, "graphql"),
        });
        expect((yield* adapter.code.mine(HOST)).items).toEqual([]);
        // `Busy` would have it rest.
        expect((yield* Effect.flip(adapter.code.mine(HOST))).reason._tag).toBe("Unavailable");
        expect(asked).toHaveLength(3);
      }
    }),
);

/** The same of an issue. */
const foundIssue = (number: number, login: string, repository: string) => ({
  ...found(number, login),
  state: "open",
  labels: [],
  created_at: "2026-01-01T10:00:00Z",
  repository_url: `https://api.github.com/repos/${repository}`,
  assignees: [user("ann")],
});

it.live("lists open issues wherever they are: those assigned to the person, and the others that they made", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "POST api.github.com/graphql": {
        data: { repository: { issue: { closedByPullRequestsReferences: { edges: [{ node: { number: 3 } }] } } } },
      },
      "GET api.github.com/search/issues": (url: URL) => {
        const isAssigned = url.searchParams.get("q")?.includes(" assignee:@me") === true;
        return {
          total_count: 1,
          incomplete_results: !isAssigned,
          items: [isAssigned ? foundIssue(1, "bob", "acme/app") : foundIssue(2, "ann", "sea/web")],
        };
      },
    });
    const { items, isPartial } = yield* adapter.issues.mine(HOST);
    expect(items[1]?.hasOpenPull).toBe(true);
    expect(items.map(({ repository, number, why }) => [repository, number, why])).toEqual([
      ["acme/app", 1, "assigned"],
      ["sea/web", 2, "own"],
    ]);
    expect(isPartial).toBe(true);
    // Else the same one would be in both, and take the room of another.
    expect(asked.map(({ query }) => query["q"])).toContain("is:issue is:open archived:false author:@me -assignee:@me");
  }),
);

it.live("finds pull requests by a search, whose words cannot lead it elsewhere", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      ...answers,
      "GET api.github.com/search/issues": { total_count: 1, incomplete_results: false, items: [{ number: 12 }] },
    });
    const seen = yield* adapter.code.pulls(APP, {
      state: "open",
      text: 'log-in repo:other/one -label "x" OR',
      isMine: true,
      awaitsMe: true,
    });
    expect(seen).toMatchObject([{ number: 12, head: "fix-login", base: "main" }]);
    expect(asked[0]?.query["q"]).toBe(
      "repo:acme/app is:pr is:open author:@me review-requested:@me log-in repo other/one label x or",
    );
  }),
);

it.live("creates an issue at once, and finds some by words", () =>
  Effect.gen(function* () {
    const issue = { ...said(1, {}), number: 5, title: "Tides", labels: [], updated_at: said(1, {}).created_at };
    const { adapter, asked } = adapterFor({
      [`POST ${REPO}/issues`]: { ...issue, state: "open", assignees: [user("ann")] },
      "GET api.github.com/search/issues": {
        total_count: 1,
        incomplete_results: false,
        items: [{ ...issue, state: "closed", assignees: [] }],
      },
    });
    const wanted = { title: "Tides", body: "High", labels: ["sea"], assignees: ["ann", "bob"] };
    const made = yield* adapter.issues.create(APP, {
      ...wanted,
      type: undefined,
      parent: undefined,
      priority: undefined,
    });
    // As GitHub leaves out what this account may not give.
    expect(made).toMatchObject({ number: 5, labels: [], assignees: [{ login: "ann" }] });
    expect(asked[0]?.json).toEqual(wanted);
    const seen = yield* adapter.issues.list(APP, { state: "closed", text: "tides", isMine: true });
    expect(seen).toMatchObject([{ number: 5, state: "closed" }]);
    expect(asked[1]?.query["q"]).toBe("repo:acme/app is:issue is:closed assignee:@me tides");
  }),
);

it.live("says in one request what has a number, and searches titles alone if that is wanted", () =>
  Effect.gen(function* () {
    const common = { ...pull, labels: [], updated_at: "2026-01-02T10:00:00Z" };
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/issues/12`]: {
        ...common,
        number: 12,
        state: "closed",
        pull_request: { merged_at: "2026-01-02T10:00:00Z" },
      },
      [`GET ${REPO}/issues/13`]: { ...common, number: 13, state: "open" },
      "GET api.github.com/search/issues": { total_count: 0, incomplete_results: false, items: [] },
    });
    expect(yield* adapter.code.numbered({ ...APP, number: 12 })).toMatchObject([{ kind: "pull", state: "merged" }]);
    expect(yield* adapter.code.numbered({ ...APP, number: 13 })).toMatchObject([{ kind: "issue", state: "open" }]);
    expect(yield* adapter.code.numbered({ ...APP, number: 14 })).toEqual([]);
    expect(asked).toHaveLength(3);

    yield* adapter.searches.find(APP, {
      kind: "pull",
      text: "login",
      inTitle: true,
      repositories: ["acme/app"],
      by: {},
    });
    expect(asked[3]?.query["q"]).toBe('is:pr repo:"acme/app" in:title login');
  }),
);

const WAITING = { id: 80, node_id: "PRR_80", user: user("ann"), body: "", state: "PENDING", html_url: "u" };
const ON_FILE = {
  verdict: "approve",
  body: "Good",
  commit: "abc",
  comments: [
    {
      body: "Split it",
      code: {
        _tag: "Place",
        commit: "abc",
        path: "logo.png",
        from: null,
        place: { side: "new", x: 12, y: 34, width: 64, height: 48 },
      },
    },
    {
      body: "Why?",
      code: {
        _tag: "Lines",
        commit: "abc",
        path: "a.ts",
        from: null,
        first: { side: "new", number: 5, before: 5 },
        last: { side: "new", number: 5, before: 5 },
      },
    },
  ],
} as const;

it.live("reviews with comments on files by one that waits until it has them", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`POST ${REPO}/pulls/12/reviews`]: WAITING,
      "POST api.github.com/graphql": { data: { addPullRequestReviewThread: { clientMutationId: null } } },
      [`POST ${REPO}/pulls/12/reviews/80/events`]: { ...WAITING, state: "APPROVED" },
      [`GET ${REPO}/pulls/12/reviews/80/comments`]: [said(81, { path: "a.ts" }), said(82, { path: "logo.png" })],
    });
    const done = yield* adapter.code.review({ ...APP, number: 12 }, ON_FILE);
    expect(done.ids).toEqual(["review:80", "code:81", "code:82"]);
    expect(asked[0]?.json).toEqual({
      commit_id: "abc",
      comments: [{ body: "Why?", path: "a.ts", line: 5, side: "RIGHT" }],
    });
    expect(asked[1]?.json).toMatchObject({
      variables: {
        v0: {
          pullRequestReviewId: "PRR_80",
          path: "logo.png",
          body: "At 12, 34 of 64 × 48 px\n\nSplit it",
          subjectType: "FILE",
        },
      },
    });
    expect(asked[2]?.json).toEqual({ event: "APPROVE", body: "Good" });
  }),
);

it.live("leaves no review that waits where GitHub refuses a comment on a file", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`POST ${REPO}/pulls/12/reviews`]: WAITING,
      "POST api.github.com/graphql": { data: null, errors: [{ message: "Path is not in the diff" }] },
      [`DELETE ${REPO}/pulls/12/reviews/80`]: WAITING,
    });
    const problem = yield* Effect.flip(adapter.code.review({ ...APP, number: 12 }, ON_FILE));
    expect(problem.detail).toContain("Path is not in the diff");
    expect(asked.map(({ route }) => route.split(" ")[0])).toEqual(["POST", "POST", "DELETE"]);
  }),
);

it.live("tells a discussion about a file from one whose line is gone", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      ...answers,
      [`GET ${REPO}/pulls/12/comments`]: [
        said(2, { path: "src/a.ts", line: null, side: "LEFT", subject_type: "line", diff_hunk: HUNK }),
        said(5, { path: "logo.png", line: null, side: "RIGHT", subject_type: "file", diff_hunk: "" }),
      ],
      "POST api.github.com/graphql": { data: { repository: null } },
    });
    const { entries } = yield* adapter.code.pull({ ...APP, number: 12 });
    const about = entries.filter(({ _tag }) => _tag === "Discussion");
    expect(about).toMatchObject([
      { path: "src/a.ts", line: null, isOutdated: true, hunk: HUNK },
      { path: "logo.png", line: null, isOnFile: true, isOutdated: false },
    ]);
    expect(about[0]).not.toHaveProperty("isOnFile");
  }),
);

it.live("reads from words where in a picture a comment is, and says that another picture is there since", () =>
  Effect.gen(function* () {
    const ofMap = (id: number, body: string, commit: string) =>
      said(id, { path: "map.png", line: null, subject_type: "file", diff_hunk: "", body, original_commit_id: commit });
    const words = "At 120, 340 of 900 × 600 px\n\nA ferry?";
    const { adapter, asked } = adapterFor({
      ...answers,
      [`GET ${REPO}/pulls/12/comments`]: [
        ofMap(2, words, "abc"),
        ofMap(3, words, "one"),
        ofMap(4, words, "two"),
        ofMap(5, `Edited. ${words}`, "one"),
      ],
      "POST api.github.com/graphql": () => ({
        data: {
          repository: {
            ...SETTINGS,
            object: { oid: asked.at(-1)?.body.includes("one:map.png") === true ? "before" : "now" },
          },
        },
      }),
    });
    const read = () => adapter.code.pull({ ...APP, number: 12 });
    const about = (yield* read()).entries.filter(({ _tag }) => _tag === "Discussion");
    const place = { side: "new", x: 120, y: 340, width: 900, height: 600 };
    expect(about).toMatchObject([
      { id: "2", isOnFile: true, place, isOutdated: false },
      { id: "3", isOnFile: true, place, isOutdated: true },
      { id: "4", isOnFile: true, place, isOutdated: false },
      { id: "5", isOnFile: true, isOutdated: false, comments: [{ body: `Edited. ${words}` }] },
    ]);
    expect(about[3]).not.toHaveProperty("place");

    const blobs = () => asked.filter(({ body }) => body.includes(":map.png")).length;
    const before = blobs();
    yield* read();
    expect(blobs()).toBe(before);
  }),
);

it.live("reviews with all comments at once, and names each as it is read later", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`POST ${REPO}/pulls/12/reviews`]: {
        id: 80,
        user: user("ann"),
        body: "Not yet",
        state: "CHANGES_REQUESTED",
        html_url: "https://github.com/acme/app/pull/12#80",
      },
      [`GET ${REPO}/pulls/12/reviews/80/comments`]: [said(81, { path: "a.ts" })],
    });
    const line = { side: "new", number: 5, before: 5 } as const;
    const done = yield* adapter.code.review(
      { ...APP, number: 12 },
      {
        verdict: "requestChanges",
        body: "Not yet",
        commit: "abc",
        comments: [
          {
            body: "Both",
            code: {
              _tag: "Lines",
              commit: "abc",
              path: "a.ts",
              from: null,
              first: { ...line, number: 4 },
              last: line,
            },
          },
        ],
      },
    );
    expect(done).toEqual({ url: "https://github.com/acme/app/pull/12#80", ids: ["review:80", "code:81"] });
    expect(asked[0]?.json).toEqual({
      commit_id: "abc",
      event: "REQUEST_CHANGES",
      body: "Not yet",
      comments: [{ body: "Both", path: "a.ts", line: 5, side: "RIGHT", start_line: 4, start_side: "RIGHT" }],
    });
  }),
);

it.live("runs the failed jobs of each run again, and checks of others by themselves", () =>
  Effect.gen(function* () {
    const failed = { conclusion: "failure" };
    const { adapter, asked } = adapterFor({
      ...answers,
      [`GET ${REPO}/commits/abc/check-runs`]: {
        total_count: 4,
        check_runs: [
          run({ id: 7 }),
          run({ id: 8, name: "build", ...failed }),
          run({ id: 9, name: "lint", ...failed }),
          run({ id: 10, name: "preview", html_url: "https://preview.example/10", ...failed }),
        ],
      },
      [`POST ${REPO}/actions/runs/1/rerun-failed-jobs`]: reply(201, {}),
      [`POST ${REPO}/check-runs/10/rerequest`]: reply(201, {}),
      [`POST ${REPO}/actions/jobs/7/rerun`]: reply(201, {}),
    });
    const at = { ...APP, number: 12 };
    const written = () => asked.map(({ route }) => route).filter((route) => route.startsWith("POST"));
    expect(yield* adapter.code.rerun(at, undefined)).toEqual(["build", "lint", "preview"]);
    expect(written()).toEqual([
      `POST ${REPO}/actions/runs/1/rerun-failed-jobs`,
      `POST ${REPO}/check-runs/10/rerequest`,
    ]);
    expect(yield* adapter.code.rerun(at, "7")).toEqual(["test"]);
    expect(written().at(-1)).toBe(`POST ${REPO}/actions/jobs/7/rerun`);
    expect(yield* Effect.flip(adapter.code.rerun(at, "70"))).toMatchObject({ reason: { _tag: "Refused" } });
  }),
);

it.live("asks for no job again while others of its run go on, as GitHub refuses that", () =>
  Effect.gen(function* () {
    const goesOn = { status: "in_progress", conclusion: null, completed_at: null };
    const { adapter, asked } = adapterFor({
      ...answers,
      [`GET ${REPO}/commits/abc/check-runs`]: {
        total_count: 3,
        check_runs: [
          run({ id: 7, conclusion: "failure" }),
          run({ id: 8, name: "build", ...goesOn }),
          run({ id: 9, name: "docs", html_url: "https://github.com/acme/app/actions/runs/2/job/9", ...goesOn }),
        ],
      },
    });
    const at = { ...APP, number: 12 };
    for (const check of [undefined, "7"]) {
      const problem = yield* Effect.flip(adapter.code.rerun(at, check));
      expect(problem).toMatchObject({
        reason: { _tag: "Early" },
        detail: expect.stringMatching(/once .* over.*\bbuild\b/),
      });
      expect(problem.detail).not.toContain("docs");
    }
    expect(asked.filter(({ route }) => route.startsWith("POST"))).toEqual([]);
  }),
);

const madeAs = (name: string, isPrivate: boolean) => ({
  full_name: name,
  html_url: `https://github.com/${name}`,
  clone_url: `https://github.com/${name}.git`,
  private: isPrivate,
});
it.live("makes a repository of the person or of an organization, private unless it is to be public", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "POST api.github.com/user/repos": reply(201, madeAs("ann/tides", true)),
      "POST api.github.com/orgs/acme/repos": reply(201, madeAs("acme/tides", false)),
      [`POST ${REPO}/forks`]: reply(202, madeAs("sea/app", false)),
    });
    const wanted = { name: "tides", description: undefined };
    expect(yield* adapter.repos.create(HOST, { ...wanted, owner: undefined, isPublic: false })).toEqual({
      repository: "ann/tides",
      url: "https://github.com/ann/tides",
      clone: "https://github.com/ann/tides.git",
      isPublic: false,
    });
    yield* adapter.repos.create(HOST, { ...wanted, owner: "acme", isPublic: true });
    expect(yield* adapter.repos.fork(APP, { owner: "sea", name: undefined })).toMatchObject({ repository: "sea/app" });
    expect(asked.map(({ json }) => json)).toEqual([
      { name: "tides", private: true },
      { name: "tides", private: false },
      { organization: "sea" },
    ]);
  }),
);

it.live("lists the repositories of the account, those pushed to last first", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET api.github.com/user/repos": reply(200, [
        { ...madeAs("ann/tides", true), pushed_at: "2026-01-02T00:00:00Z" },
        { ...madeAs("acme/empty", false), pushed_at: null },
      ]),
    });
    expect(yield* adapter.repos.own(HOST)).toEqual([
      {
        repository: "ann/tides",
        url: "https://github.com/ann/tides",
        clone: "https://github.com/ann/tides.git",
        isPublic: false,
        changedAt: Date.UTC(2026, 0, 2),
      },
      {
        repository: "acme/empty",
        url: "https://github.com/acme/empty",
        clone: "https://github.com/acme/empty.git",
        isPublic: true,
        changedAt: 0,
      },
    ]);
    expect(asked).toHaveLength(1);
  }),
);

it.live("makes a release of a tag, and reads the latest one or one by its tag", () =>
  Effect.gen(function* () {
    const release = {
      id: 1,
      tag_name: "v1",
      name: null,
      html_url: "https://github.com/acme/app/releases/tag/v1",
      body: "The first",
      draft: false,
      prerelease: false,
      published_at: "2026-01-01T10:00:00Z",
      assets: [{ name: "app.tar.gz" }],
    };
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/releases`]: [{ ...release, tag_name: "v2", draft: true, published_at: null }, release],
      [`GET ${REPO}/releases/latest`]: release,
      [`GET ${REPO}/releases/tags/v1`]: release,
      [`POST ${REPO}/releases`]: reply(201, { ...release, draft: true, published_at: null }),
    });
    const read = {
      tag: "v1",
      title: "v1",
      url: "https://github.com/acme/app/releases/tag/v1",
      notes: "The first",
      isDraft: false,
      isPrerelease: false,
      at: Date.parse("2026-01-01T10:00:00Z"),
      files: ["app.tar.gz"],
    };
    expect(yield* adapter.repos.releases(APP)).toMatchObject([{ tag: "v2", isDraft: true, at: null }, read]);
    expect(yield* adapter.repos.release(APP, undefined)).toEqual(read);
    expect(yield* adapter.repos.release(APP, "v1")).toEqual(read);
    yield* adapter.repos.createRelease(APP, {
      tag: "v1",
      from: "next",
      title: "Tides",
      notes: "The first",
      isDraft: true,
      isPrerelease: false,
    });
    expect(asked.at(-1)?.json).toEqual({
      tag_name: "v1",
      target_commitish: "next",
      name: "Tides",
      body: "The first",
      draft: true,
      prerelease: false,
    });
  }),
);

const RUNS = "https://github.com/acme/app/actions/runs";
const ofRun = (id: number) => ({
  id,
  html_url: `${RUNS}/${id}`,
  path: ".github/workflows/release.yml@main",
  head_branch: "main",
  head_sha: "abc",
  status: "in_progress",
  conclusion: null,
  repository: { full_name: "Acme/App" },
});

it.live("runs a workflow on the main branch, and reads how its run and jobs are", () =>
  Effect.gen(function* () {
    const page = "https://github.com/acme/app/actions/runs/5";
    const at = "2026-01-01T10:00:00Z";
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}`]: { default_branch: "main" },
      [`POST ${REPO}/actions/workflows/release.yml/dispatches`]: { workflow_run_id: 5, run_url: "u", html_url: page },
      [`GET ${REPO}/actions/runs/5`]: {
        ...ofRun(5),
        status: "completed",
        conclusion: "startup_failure",
      },
      [`GET ${REPO}/actions/runs/5/jobs`]: {
        total_count: 2,
        jobs: [
          { id: 7, name: "build", status: "completed", conclusion: "success", started_at: at, completed_at: at },
          { id: 8, name: "publish", status: "waiting", conclusion: null, started_at: at, completed_at: null },
        ],
      },
      [`GET ${REPO}/actions/runs/5/artifacts`]: {
        total_count: 2,
        artifacts: [
          { id: 9, name: "app", size_in_bytes: 1200, expired: false },
          { id: 10, name: "old", size_in_bytes: 1200, expired: true },
        ],
      },
    });
    const wanted = { workflow: "release.yml", ref: undefined, inputs: { dry: true, count: 2 }, variables: {} };
    expect(yield* adapter.repos.start(APP, wanted)).toEqual({ id: 5, url: page });
    expect(asked.at(-1)?.json).toEqual({ ref: "main", inputs: { dry: "true", count: "2" }, return_run_details: true });
    expect(yield* adapter.repos.run(APP, 5)).toMatchObject({
      url: page,
      ref: "main",
      commit: "abc",
      state: "failure",
      jobs: [
        { id: "7", name: "build", state: "success", hasLog: true },
        { id: "8", name: "publish", state: "waiting", hasLog: false },
      ],
      artifacts: [{ id: "9", name: "app", size: 1200 }],
    });
    expect(yield* Effect.flip(adapter.repos.start(APP, { ...wanted, workflow: undefined }))).toMatchObject({
      reason: { _tag: "Refused" },
    });
  }),
);

it.live("finds the runs of a commit, and cancels one", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/actions/runs`]: { total_count: 1, workflow_runs: [ofRun(5)] },
      [`GET ${REPO}/actions/runs/5`]: ofRun(5),
      [`POST ${REPO}/actions/runs/5/cancel`]: reply(202, {}),
    });
    expect(yield* adapter.repos.runs(APP, { commit: "abc", branch: undefined })).toEqual([
      { id: 5, url: `${RUNS}/5`, workflow: "release.yml", ref: "main", commit: "abc", state: "pending" },
    ]);
    expect(asked[0]?.query).toMatchObject({ head_sha: "abc" });
    expect(asked[0]?.query).not.toHaveProperty("branch");
    expect(yield* adapter.repos.ofRun(APP, 5)).toEqual({ repository: "Acme/App", workflow: "release.yml" });
    yield* adapter.repos.cancel(APP, 5);
    expect(asked.at(-1)?.route).toBe(`POST ${REPO}/actions/runs/5/cancel`);
  }),
);

it.live("gets an artifact from where GitHub keeps it, which never sees the token", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/actions/artifacts/9/zip`]: reply(302, "", { location: "https://storage.example/9?signed=1" }),
      "GET storage.example/9": "zipped",
    });
    const artifact = yield* adapter.repos.artifact(APP, "9");
    expect(yield* artifact.text).toBe("zipped");
    expect(asked.map(({ authorization }) => authorization)).toEqual(["Bearer secret-token", undefined]);
    expect(yield* Effect.flip(adapter.repos.artifact(APP, "10"))).toMatchObject({ reason: { _tag: "Missing" } });
  }),
);

it.live("names a workflow by its file and the repository as GitHub does, also one that is meant by its number", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      [`GET ${REPO}`]: { full_name: "Acme/App" },
      [`GET ${REPO}/actions/workflows/77`]: { id: 77, name: "Tests", path: ".github/workflows/tests.yml" },
    });
    expect(yield* adapter.repos.runOf(APP, "77")).toEqual({ repository: "Acme/App", workflow: "tests.yml" });
    expect(yield* Effect.flip(adapter.repos.runOf(APP, undefined))).toMatchObject({ reason: { _tag: "Refused" } });
  }),
);

it.live("says that a workflow runs where a server does not say which run it is", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      [`POST ${REPO}/actions/workflows/release.yml/dispatches`]: reply(204),
    });
    const wanted = { workflow: "release.yml", ref: "main", inputs: {}, variables: {} };
    const { detail } = yield* Effect.flip(adapter.repos.start(APP, wanted));
    expect(detail).toContain("Do not start it again");
  }),
);

const foundBy = (id: number, more: object = {}) => ({
  id,
  number: id,
  html_url: `https://github.com/acme/app/issues/${id}`,
  repository_url: "https://api.github.com/repos/acme/app",
  title: `About ${id}`,
  state: "open",
  user: user("bob"),
  labels: [{ name: "bug", color: "ff0000" }],
  created_at: "2026-01-01T10:00:00Z",
  updated_at: "2026-01-01T10:00:00Z",
  ...more,
});

it.live("reads all that a search in GitHub's own words finds, by the IDs that stay", () =>
  Effect.gen(function* () {
    const pages = [
      Array.from({ length: 100 }, (_, index) => foundBy(index + 1)),
      [foundBy(101, { pull_request: { url: "u" } })],
    ];
    const { adapter, asked } = adapterFor({
      "GET api.github.com/search/issues": (url: URL) => ({
        total_count: 101,
        incomplete_results: false,
        items: pages[Number(url.searchParams.get("page")) - 1],
      }),
    });
    const all = yield* adapter.searches.all(HOST, "is:open label:bug org:acme");
    expect(all).toHaveLength(101);
    expect(all[0]).toEqual({
      id: "1",
      kind: "issue",
      repository: "acme/app",
      number: 1,
      url: "https://github.com/acme/app/issues/1",
      title: "About 1",
      author: expect.objectContaining({ login: "bob" }),
      labels: [{ name: "bug", color: "#ff0000" }],
    });
    expect(all.at(-1)).toMatchObject({ id: "101", kind: "pull" });
    expect(asked.map(({ query }) => query)).toMatchObject([
      { q: "is:open label:bug org:acme", sort: "created", order: "asc", page: "1" },
      { page: "2" },
    ]);
  }),
);

it.live.each([
  { what: "finds too much", answer: { total_count: 501, incomplete_results: false }, reason: { _tag: "Refused" } },
  {
    what: "was not gone through",
    answer: { total_count: 1, incomplete_results: true },
    reason: { _tag: "Unavailable" },
  },
])("takes no part for the whole of a search that $what", ({ answer, reason }) =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({ "GET api.github.com/search/issues": { ...answer, items: [foundBy(1)] } });
    expect(yield* Effect.flip(adapter.searches.all(HOST, "is:open"))).toMatchObject({ reason });
  }),
);

it.live("says which branch is the main one, and which are kept from pushes, also by rules for their names", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      [`GET ${REPO}`]: { default_branch: "main" },
      [`GET ${REPO}/branches/main`]: { name: "main", protected: false },
      [`GET ${REPO}/branches/release`]: { name: "release", protected: true },
      [`GET ${REPO}/rules/branches/main`]: [],
      [`GET ${REPO}/rules/branches/release`]: reply(403, { message: "Upgrade to GitHub Pro" }),
      [`GET ${REPO}/rules/branches/v2`]: [{ type: "pull_request" }],
      [`GET ${REPO}/rules/branches/fix`]: [{ type: "non_fast_forward" }, { type: "commit_message_pattern" }],
    });
    const branch = (name: string) => adapter.repos.branch(APP, name);
    expect(yield* branch("main")).toEqual({ isMain: true, isProtected: false });
    expect(yield* branch("release")).toEqual({ isMain: false, isProtected: true });
    // Neither is there yet.
    expect(yield* branch("v2")).toEqual({ isMain: false, isProtected: true });
    expect(yield* branch("fix")).toEqual({ isMain: false, isProtected: false });
  }),
);

const ASSETS = "https://github.com/user-attachments/assets";
const ID = "3f2a1b9c-0d4e-4f5a-8b6c-7d8e9f0a1b2c";
const IMAGE = reply(200, "bytes", { "content-type": "image/png" });

it.live("gets pictures of texts where it gives them to who has a token, and takes that nowhere else", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET github.com/user-attachments/assets/${ID}`]: reply(302, "", { location: "https://storage.example/a?sig=1" }),
      "GET storage.example/a": IMAGE,
      // The branch is `feature/tides`.
      [`GET ${REPO}/contents/docs/map.png`]: (url: URL) =>
        url.searchParams.get("ref") === "feature/tides" ? IMAGE : reply(404),
    });
    const get = (address: string) => adapter.picture(APP, { address });
    // The second one is good for some minutes only, and has the ID of the first.
    const both = [`${ASSETS}/${ID}`, `https://private-user-images.githubusercontent.com/1/23-${ID}.png?jwt=old`];
    for (const address of both) {
      expect((yield* get(address)).headers["content-type"]).toBe("image/png");
    }
    const way = [
      [`GET github.com/user-attachments/assets/${ID}`, "Bearer secret-token"],
      ["GET storage.example/a", undefined],
    ];
    expect(asked.map(({ route, authorization }) => [route, authorization])).toEqual([...way, ...way]);
    for (const address of [
      "https://github.com/acme/app/raw/feature/tides/docs/map.png",
      "https://github.com/acme/app/blob/feature/tides/docs/map.png?raw=true",
      "https://raw.githubusercontent.com/acme/app/refs/heads/feature/tides/docs/map.png",
    ]) {
      expect((yield* get(address)).status).toBe(200);
    }
    expect(yield* Effect.flip(get(`${ASSETS}/none`))).toMatchObject({ reason: { _tag: "Missing" } });
  }),
);

it.live("gets what Git LFS has where GitHub says that it is, and leaves the token behind", () =>
  Effect.gen(function* () {
    const stored = { oid: "1".repeat(64), size: 5 };
    const batch = (download: unknown) => ({ objects: [{ ...stored, actions: { download } }] });
    const { adapter, asked } = adapterFor({
      "POST github.com/acme/app.git/info/lfs/objects/batch": batch({
        href: "https://storage.example/lfs/1?sig=1",
        header: { "x-signed": "yes" },
      }),
      "GET storage.example/lfs/1": IMAGE,
    });
    const address = "https://github.com/acme/app/raw/main/docs/map.png";
    expect((yield* adapter.picture(APP, { address, stored })).status).toBe(200);
    expect(asked.map(({ route, authorization }) => [route, authorization])).toEqual([
      ["POST github.com/acme/app.git/info/lfs/objects/batch", `Basic ${btoa("oauth2:secret-token")}`],
      ["GET storage.example/lfs/1", undefined],
    ]);

    for (const answer of [
      { objects: [{ ...stored, error: { code: 404 } }] },
      batch({ href: "http://storage.example/lfs/1" }),
    ]) {
      const none = adapterFor({
        "POST github.com/acme/app.git/info/lfs/objects/batch": answer,
        "GET storage.example/lfs/1": IMAGE,
      });
      expect(yield* Effect.flip(none.adapter.picture(APP, { address, stored }))).toMatchObject({
        reason: { _tag: "Missing" },
      });
    }
  }),
);

it("knows which pictures only GitHub itself shows", () => {
  const at = { address: "https://github.com", repository: "acme/app" };
  const known = (src: string) => pictureOnHost(at, FORGE, src);
  for (const src of [
    `${ASSETS}/${ID}`,
    "https://github.com/user-attachments/files/7/map.png",
    `https://private-user-images.githubusercontent.com/1/23-${ID}.png?jwt=x`,
    "https://raw.githubusercontent.com/acme/app/main/a.png",
  ]) {
    expect(known(src)).toBe(src);
  }
  expect(known("../blob/main/docs/a.png?raw=true")).toBe("https://github.com/acme/app/blob/main/docs/a.png?raw=true");
  expect(known("/acme/app/raw/main/a.png")).toBe("https://github.com/acme/app/raw/main/a.png");
  for (const src of [
    "",
    "docs/a.png",
    "data:image/png;base64,x",
    "https://img.shields.io/a.svg",
    "https://github.com/acme/app/blob/main/a.png",
    "https://github.com/logout",
    `http://github.com/user-attachments/assets/${ID}`,
    `https://github.com.evil.example/user-attachments/assets/${ID}`,
    `https://github.com/user-attachments/assets/../../settings`,
  ]) {
    expect(known(src)).toBeUndefined();
  }
  const own = { address: "https://git.acme.dev", repository: "acme/app" };
  expect(pictureOnHost(own, FORGE, `https://git.acme.dev/user-attachments/assets/${ID}`)).toBeDefined();
  // That is of somebody else's host there.
  expect(pictureOnHost(own, FORGE, "https://raw.githubusercontent.com/acme/app/main/a.png")).toBeUndefined();
  expect(videoOnHost(at, FORGE, `${ASSETS}/${ID}`)).toBeDefined();
  expect(videoOnHost(at, FORGE, "https://github.com/acme/app/raw/main/a.png")).toBeUndefined();
});

const SHOT = { name: "map.png", type: "image/png", bytes: new TextEncoder().encode("a map") } as const;

it.live("puts a picture where GitHub's own program does, for the repository, and reads it back", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}`]: { id: 77, private: false, archived: false, permissions: { push: true } },
      "POST uploads.github.com/user-attachments/assets": reply(201, { id: 1, url: `${ASSETS}/${ID}` }),
      [`GET github.com/user-attachments/assets/${ID}`]: IMAGE,
    });
    expect(yield* adapter.uploads.terms(APP)).toEqual({ largest: 10 * 1024 * 1024, isPublic: true });
    const address = yield* adapter.uploads.put(APP, SHOT);
    const sent = asked.at(-1);
    expect(sent).toMatchObject({
      query: { name: "map.png", content_type: "image/png", repository_id: "77" },
      authorization: "Bearer secret-token",
      body: "a map",
    });
    expect(pictureOnHost(APP, FORGE, address)).toBe(address);
    expect((yield* adapter.picture(APP, { address })).status).toBe(200);
  }),
);

it.live("says why GitHub takes no picture: who may not write, a server of one's own, a refusal", () =>
  Effect.gen(function* () {
    const reader = adapterFor({ [`GET ${REPO}`]: { id: 77, private: true, permissions: { push: false } } });
    expect(yield* Effect.flip(reader.adapter.uploads.terms(APP))).toMatchObject({
      reason: { _tag: "Forbidden" },
      detail: expect.stringContaining("may write to acme/app"),
    });
    const own = adapterFor({});
    expect(yield* Effect.flip(own.adapter.uploads.terms({ ...APP, address: "https://git.acme.dev" }))).toMatchObject({
      reason: { _tag: "Refused" },
    });
    expect(own.asked).toEqual([]);
    const { adapter } = adapterFor({
      [`GET ${REPO}`]: { id: 77, private: false, permissions: { push: true } },
      "POST uploads.github.com/user-attachments/assets": reply(422, { message: "content_type is not included" }),
    });
    expect(yield* Effect.flip(adapter.uploads.put(APP, SHOT))).toMatchObject({
      reason: { _tag: "Refused" },
      detail: expect.stringContaining("content_type is not included"),
    });
  }),
);

it.live("finds for a person what is over too, by one or the other of what they chose", () =>
  Effect.gen(function* () {
    const merged = {
      ...foundBy(7),
      updated_at: "2026-01-02T10:00:00Z",
      state: "closed",
      pull_request: { merged_at: "2026-01-02T10:00:00Z" },
    };
    const { adapter, asked } = adapterFor({
      "GET api.github.com/search/issues": { total_count: 63, incomplete_results: false, items: [merged] },
    });
    const seen = yield* adapter.searches.find(HOST, {
      kind: "pull",
      text: 'gauge repo:other/one "x',
      repositories: ["acme/app", "sea/web"],
      by: {
        author: ["@me", "ewa"],
        label: ['a "bug"', "tides"],
        checks: ["failing", "pending"],
        review: ["approved", "changesRequested"],
        draft: ["draft"],
        priority: ["High"],
      },
    });
    // GitHub takes the same word twice for either, two labels only with a comma, and of reviews the last alone.
    expect(asked.map(({ query }) => query["q"])).toEqual([
      'is:pr repo:"acme/app" repo:"sea/web" author:@me author:"ewa" status:failure status:pending label:"a bug","tides" draft:true gauge repo other/one x',
    ]);
    expect(seen).toMatchObject({ total: 63, isPartial: false, unused: ["priority", "review"] });
    expect(seen.items).toMatchObject([{ repository: "acme/app", number: 7, state: "merged" }]);
  }),
);

it.live("asks nothing of issues that only pull requests have, and says so", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET api.github.com/search/issues": { total_count: 0, incomplete_results: true, items: [] },
    });
    const seen = yield* adapter.searches.find(HOST, {
      kind: "issue",
      text: "",
      state: "closed",
      repositories: [],
      by: { assignee: ["@me"], checks: ["failing"], draft: ["draft"] },
    });
    expect(asked[0]?.query["q"]).toBe("is:issue is:closed assignee:@me");
    expect(seen).toEqual({ total: 0, isPartial: true, unused: ["checks", "draft"], items: [] });
  }),
);

const GRAPHQL = "POST api.github.com/graphql";
const AT = { ...APP, number: 12 };
const REVIEWS = {
  dismiss_stale_reviews_on_push: false,
  require_code_owner_review: false,
  require_last_push_approval: false,
  required_approving_review_count: 0,
  required_review_thread_resolution: false,
};
const QUEUE = {
  check_response_timeout_minutes: 60,
  grouping_strategy: "ALLGREEN",
  max_entries_to_build: 5,
  max_entries_to_merge: 5,
  min_entries_to_merge: 1,
  min_entries_to_merge_wait_minutes: 5,
};
const SELF = { "GET api.github.com/user": user("ann") };
const outcomeOf = <A>(change: Effect.Effect<A, ForgeProblem>) =>
  Effect.match(change, { onSuccess: () => "done" as const, onFailure: ({ reason }) => reason._tag });

it.live("brings the base into the branch by a merge or a rebase, but not into one with other commits by now", () =>
  Effect.gen(function* () {
    // It is done only some looks after GitHub has answered.
    let looks = 0;
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/pulls/12`]: () => {
        looks += 1;
        return { ...pull, node_id: "PR_12", head: { ...pull.head, sha: looks > 2 ? "new" : "abc" } };
      },
      [`PUT ${REPO}/pulls/12/update-branch`]: reply(202, { message: "Updating" }),
      [GRAPHQL]: { data: { updatePullRequestBranch: { clientMutationId: null } } },
    });
    expect(yield* outcomeOf(adapter.code.updateBranch(AT, { way: "merge", commit: "old" }))).toBe("Changed");
    expect(yield* outcomeOf(adapter.code.updateBranch(AT, { way: "rebase", commit: "old" }))).toBe("Changed");
    expect(writesIn(asked)).toEqual([]);
    looks = 0;
    yield* adapter.code.updateBranch(AT, { way: "merge", commit: "abc" });
    expect(looks).toBe(3);
    looks = 0;
    yield* adapter.code.updateBranch(AT, { way: "rebase", commit: "abc" });
    expect(writesIn(asked)).toEqual([
      ["PUT /pulls/12/update-branch", { expected_head_sha: "abc" }],
      [GRAPHQL, expect.anything()],
    ]);
    expect(asked.find(({ route }) => route === GRAPHQL)?.body).toMatch(/PR_12.*abc.*REBASE|REBASE.*abc/s);
  }),
);

it.live("says that a pull request is behind, merges by itself, or comes from a fork", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      ...answers,
      [`GET ${REPO}/pulls/12`]: {
        ...pull,
        mergeable_state: "behind",
        auto_merge: { merge_method: "squash", enabled_by: user("ann"), commit_title: null, commit_message: null },
        head: { ...pull.head, repo: null },
        base: { ...pull.base, repo: { ...pull.base.repo, full_name: "acme/app" } },
      },
    });
    expect(yield* adapter.code.pull(AT)).toMatchObject({
      isBehind: true,
      isFromFork: true,
      mergesBy: "squash",
      merging: "blocked",
    });
  }),
);

const ofPulls = (...ways: ReadonlyArray<string>) => ({
  type: "pull_request",
  parameters: { ...REVIEWS, allowed_merge_methods: ways },
});

it.live("offers only the ways to merge that both the repository and the rules of the branch leave", () =>
  Effect.gen(function* () {
    const allowed = Effect.fnUntraced(function* (settings: object | null, rules: unknown) {
      const { adapter } = adapterFor({
        ...answers,
        [`GET ${REPO}/rules/branches/main`]: rules,
        [GRAPHQL]:
          settings === null
            ? reply(200, { data: null, errors: [{ message: "Resource not accessible by personal access token" }] })
            : { data: { repository: { ...SETTINGS, ...settings } } },
      });
      const { methods, areMethodsGuessed = false } = yield* adapter.code.pull(AT);
      return areMethodsGuessed ? [...methods, "?"] : methods;
    });
    const all = { squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: true };
    const squashOnly = { ...all, mergeCommitAllowed: false, rebaseMergeAllowed: false };
    const linear = { type: "required_linear_history" };
    const queue = { type: "merge_queue", parameters: { ...QUEUE, merge_method: "REBASE" } };
    const older = { refUpdateRule: { requiresLinearHistory: true } };

    expect(yield* allowed(squashOnly, [ofPulls("merge", "squash", "rebase"), { type: "deletion" }])).toEqual([
      "squash",
    ]);
    expect(yield* allowed(all, [ofPulls("merge", "rebase"), linear])).toEqual(["rebase"]);
    expect(yield* allowed(all, [queue])).toEqual(["rebase"]);
    expect(yield* allowed({ ...all, ref: older }, [])).toEqual(["squash", "rebase"]);
    // An older server has no such rules.
    expect(yield* allowed(squashOnly, reply(404, { message: "Not Found" }))).toEqual(["squash"]);
    // What GitHub keeps to itself is not taken for allowed without a word, and what it does say still counts.
    const kept = reply(403, { message: "Resource not accessible" });
    expect(yield* allowed(squashOnly, kept)).toEqual(["squash", "?"]);
    expect(yield* allowed(null, [linear])).toEqual(["squash", "rebase", "?"]);
    expect(yield* allowed(null, kept)).toEqual(["squash", "merge", "rebase", "?"]);
  }),
);

const termsOf = (more: object, standing: string, canWait = false) =>
  adapterFor({
    [GRAPHQL]: {
      data: {
        repository: {
          autoMergeAllowed: true,
          viewerCanAdminister: true,
          ...more,
          pullRequest: { viewerCanEnableAutoMerge: canWait, mergeStateStatus: standing },
        },
      },
    },
  }).adapter.code.terms(AT);

it.live("says why GitHub would not merge it later, and where that is changed if the account may", () =>
  Effect.gen(function* () {
    expect(yield* termsOf({}, "BLOCKED", true)).toEqual({ _tag: "CanWait" });
    expect(yield* termsOf({ autoMergeAllowed: false }, "BLOCKED")).toEqual({
      _tag: "TurnedOff",
      settings: "https://github.com/acme/app/settings#merge-button-settings",
    });
    // Its checks run, and none of them is required.
    expect(yield* termsOf({}, "UNSTABLE")).toEqual({
      _tag: "NothingMissing",
      settings: "https://github.com/acme/app/settings/rules",
    });
    expect(yield* termsOf({ viewerCanAdminister: false }, "UNSTABLE")).toEqual({ _tag: "NothingMissing" });
    expect(yield* termsOf({}, "DIRTY")).toEqual({ _tag: "NotNow" });
  }),
);

it.live("has GitHub merge it once it is ready, for the commit that was seen, and takes that back", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/pulls/12`]: { ...pull, node_id: "PR_12" },
      [GRAPHQL]: {
        data: {
          enablePullRequestAutoMerge: { clientMutationId: null },
          disablePullRequestAutoMerge: { clientMutationId: null },
        },
      },
    });
    yield* adapter.code.mergeLater(AT, { method: "squash", commit: "abc" });
    const on = asked.at(-1)?.body;
    yield* adapter.code.mergeLater(AT, null);
    const off = asked.at(-1)?.body;
    expect(on).toContain("enablePullRequestAutoMerge");
    expect(on).toContain("SQUASH");
    expect(on).toContain("abc");
    expect(off).toContain("disablePullRequestAutoMerge");
    expect(off).toContain("PR_12");
  }),
);

it.live("deletes a branch only at the commit that was merged, and makes it again", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/git/ref/heads/fix-login`]: { ref: "refs/heads/fix-login", object: { sha: "abc", type: "commit" } },
      [`GET ${REPO}/git/ref/heads%2Ffix-login`]: {
        ref: "refs/heads/fix-login",
        object: { sha: "abc", type: "commit" },
      },
      [`DELETE ${REPO}/git/refs/heads/fix-login`]: reply(204),
      [`DELETE ${REPO}/git/refs/heads%2Ffix-login`]: reply(204),
      [`POST ${REPO}/git/refs`]: reply(201, { ref: "refs/heads/fix-login", object: { sha: "abc" } }),
    });
    expect(yield* adapter.code.headBranch(APP, "fix-login")).toEqual({ commit: "abc" });
    expect(yield* adapter.code.headBranch(APP, "gone")).toEqual({ commit: null });
    expect(yield* outcomeOf(adapter.code.deleteBranch(APP, { name: "fix-login", commit: "old" }))).toBe("Changed");
    expect(writesIn(asked)).toEqual([]);
    // Somebody was faster.
    yield* adapter.code.deleteBranch(APP, { name: "gone", commit: "abc" });
    expect(writesIn(asked)).toEqual([]);
    yield* adapter.code.deleteBranch(APP, { name: "fix-login", commit: "abc" });
    yield* adapter.code.restoreBranch(APP, { name: "fix-login", commit: "abc" });
    expect(writesIn(asked)).toEqual([
      [expect.stringMatching(/^DELETE \/git\/refs\/heads(\/|%2F)fix-login$/), undefined],
      ["POST /git/refs", { ref: "refs/heads/fix-login", sha: "abc" }],
    ]);
  }),
);

it.live("opens a pull request that reverts a merged one", () =>
  Effect.gen(function* () {
    const made = { number: 13, url: "https://github.com/acme/app/pull/13" };
    const { adapter } = adapterFor({
      [`GET ${REPO}/pulls/12`]: { ...pull, node_id: "PR_12" },
      [GRAPHQL]: { data: { revertPullRequest: { revertPullRequest: made } } },
    });
    expect(yield* adapter.code.revert(AT)).toEqual(made);
  }),
);

const commentAt = (comment: string) => ({ ...AT, kind: "pull" as const, comment });

it.live("edits and deletes comments of each kind, but not one that is another by now, and no review", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/issues/comments/1`]: said(1, {}),
      [`PATCH ${REPO}/issues/comments/1`]: said(1, {}),
      [`DELETE ${REPO}/issues/comments/1`]: reply(204),
      [`GET ${REPO}/pulls/comments/2`]: said(2, {}),
      [`PATCH ${REPO}/pulls/comments/2`]: said(2, {}),
      [`DELETE ${REPO}/pulls/comments/2`]: reply(204),
      [`GET ${REPO}/pulls/12/reviews/3`]: { ...said(3, {}), state: "COMMENTED" },
      [`PUT ${REPO}/pulls/12/reviews/3`]: { ...said(3, {}), state: "COMMENTED" },
    });
    const late = adapter.comments.edit(commentAt("comment:1"), { body: "new", was: "older" });
    expect(yield* outcomeOf(late)).toBe("Changed");
    expect(writesIn(asked)).toEqual([]);
    yield* adapter.comments.edit(commentAt("comment:1"), { body: "new", was: "said 1" });
    yield* adapter.comments.edit(commentAt("code:2"), { body: "new", was: "said 2" });
    yield* adapter.comments.edit(commentAt("review:3"), { body: "new", was: "said 3" });
    yield* adapter.comments.remove(commentAt("comment:1"));
    yield* adapter.comments.remove(commentAt("code:2"));
    expect(yield* outcomeOf(adapter.comments.remove(commentAt("review:3")))).toBe("Refused");
    expect(writesIn(asked)).toEqual([
      ["PATCH /issues/comments/1", { body: "new" }],
      ["PATCH /pulls/comments/2", { body: "new" }],
      ["PUT /pulls/12/reviews/3", { body: "new" }],
      ["DELETE /issues/comments/1", undefined],
      ["DELETE /pulls/comments/2", undefined],
    ]);
  }),
);

it.live("counts reactions without asking for them, says whose they are, and takes back only the person's own", () =>
  Effect.gen(function* () {
    const none = { laugh: 0, hooray: 0, confused: 0, heart: 0, rocket: 0, eyes: 0 };
    const there = [
      { id: 71, content: "+1", user: user("bob") },
      { id: 72, content: "+1", user: user("ann") },
      { id: 73, content: "eyes", user: user("bob") },
    ];
    const { adapter, asked } = adapterFor({
      ...answers,
      ...SELF,
      [`GET ${REPO}/issues/12/comments`]: [
        said(1, { reactions: { ...none, url: "u", total_count: 3, "+1": 2, "-1": 0, eyes: 1 } }),
      ],
      [`GET ${REPO}/issues/comments/1/reactions`]: (url: URL) => {
        const content = url.searchParams.get("content");
        return there.filter((one) => content === null || one.content === content);
      },
      [`POST ${REPO}/issues/comments/1/reactions`]: reply(201, there[1]),
      [`DELETE ${REPO}/issues/comments/1/reactions/72`]: reply(204),
    });
    const read = yield* adapter.code.pull(AT);
    const [said1] = read.entries.flatMap((entry) => (entry._tag === "Said" ? [entry.comment] : []));
    expect(said1?.reactions).toEqual([
      { feeling: "up", count: 2 },
      { feeling: "eyes", count: 1 },
    ]);
    const of = { ...AT, kind: "pull" as const, comment: "comment:1" };
    expect(yield* adapter.reactions.of(of)).toEqual([
      { feeling: "up", people: ["bob", "ann"], isMine: true },
      { feeling: "eyes", people: ["bob"], isMine: false },
    ]);
    asked.length = 0;
    yield* adapter.reactions.set(of, { feeling: "heart", isOn: true });
    yield* adapter.reactions.set(of, { feeling: "up", isOn: false });
    // It is not theirs.
    yield* adapter.reactions.set(of, { feeling: "eyes", isOn: false });
    expect(writesIn(asked)).toEqual([
      ["POST /issues/comments/1/reactions", { content: "heart" }],
      ["DELETE /issues/comments/1/reactions/72", undefined],
    ]);
  }),
);

it.live("reads which files were seen, also those that changed since, and marks one", () =>
  Effect.gen(function* () {
    const files = [
      { path: "a.ts", viewerViewedState: "VIEWED" },
      { path: "b.ts", viewerViewedState: "UNVIEWED" },
      { path: "c.ts", viewerViewedState: "DISMISSED" },
    ];
    const edges = files.map((node) => ({ node }));
    const { adapter, asked } = adapterFor({
      [GRAPHQL]: {
        data: {
          repository: {
            pullRequest: { id: "PR_12", files: { edges, pageInfo: { hasNextPage: false, endCursor: null } } },
          },
          markFileAsViewed: { clientMutationId: null },
          unmarkFileAsViewed: { clientMutationId: null },
        },
      },
    });
    expect(yield* adapter.seen.of(AT)).toEqual([
      { path: "a.ts", seen: "seen" },
      { path: "c.ts", seen: "changed" },
    ]);
    yield* adapter.seen.mark(AT, { path: "b.ts", isSeen: true });
    expect(asked.at(-1)?.body).toContain("markFileAsViewed");
    expect(asked.at(-1)?.body).toContain("b.ts");
    yield* adapter.seen.mark(AT, { path: "b.ts", isSeen: false });
    expect(asked.at(-1)?.body).toContain("unmarkFileAsViewed");
  }),
);

it.live("finds the workflows of a fork that wait for a person, and lets one run", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      [`GET ${REPO}/actions/runs`]: {
        total_count: 1,
        workflow_runs: [{ id: 5, name: "CI", html_url: "https://github.com/acme/app/actions/runs/5" }],
      },
      [`POST ${REPO}/actions/runs/5/approve`]: reply(201, {}),
    });
    expect(yield* adapter.forkRuns.waiting(APP, "abc")).toEqual([
      { id: 5, name: "CI", url: "https://github.com/acme/app/actions/runs/5" },
    ]);
    expect(asked[0]?.query).toMatchObject({ head_sha: "abc", status: "action_required" });
    yield* adapter.forkRuns.approve(APP, 5);
    expect(asked.at(-1)?.route).toBe(`POST ${REPO}/actions/runs/5/approve`);
  }),
);

it.effect("keeps conditional reads after a waitlist refusal and tries again only after the account cooldown", () =>
  Effect.gen(function* () {
    const subscription = "POST api.github.com/event-subscriptions";
    const { asked, http } = answering({
      answers: {
        ...answers,
        [subscription]: reply(403, { message: "Event subscriptions are not enabled for this account" }),
        [`GET ${REPO}/pulls/12`]: reply(200, pull, { etag: "first" }),
      },
      missing: {},
    });
    const tags: Array<string | undefined> = [];
    const { code } = yield* makeAdapter().pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.tap(http, ({ request }) =>
          Effect.sync(() => {
            if (request.url.endsWith("/pulls/12")) {
              tags.push(request.headers["if-none-match"]);
            }
          }),
        ),
      ),
    );
    const watch = (number: number) =>
      code
        .listen(
          { accountId: AccountId.make("one"), repository: APP.repository, number, kind: "pull" },
          Effect.succeed(HOST),
          Effect.die("No events expected"),
          Effect.void,
        )
        .pipe(Effect.forkScoped);
    yield* code.pull({ ...APP, number: 12 }, { isLook: true });
    yield* watch(12);
    yield* watch(13);
    yield* TestClock.adjust("1 minute");
    yield* code.pull({ ...APP, number: 12 }, { isLook: true });
    expect(tags).toEqual([undefined, "first"]);
    expect(asked.filter(({ route }) => route === subscription)).toHaveLength(1);
    yield* TestClock.adjust("1 hour");
    expect(asked.filter(({ route }) => route === subscription)).toHaveLength(2);
  }),
);
