import type { CodeLines, ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { commitOn, itemOn } from "@loft/plugin-coding/pages";
import { pictureOnHost } from "@loft/plugin-coding/contract/pictures";
import { answering, reply } from "@loft/plugin-coding/testing/answering";
import type { Reply } from "@loft/plugin-coding/testing/answering";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import * as HttpClient from "effect/http/HttpClient";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { FORGE, makeAdapter } from "./adapter.ts";

const refusal = (status: number, headers: Readonly<Record<string, string>> = {}) =>
  reply(status, { message: `${status} refused` }, headers);

/** A list in several pages. */
const inPages =
  (...pages: ReadonlyArray<ReadonlyArray<unknown>>) =>
  (url: URL) => {
    const page = Number(url.searchParams.get("page") ?? 1);
    const following = new URL(url);
    following.searchParams.set("page", String(page + 1));
    return reply(200, pages[page - 1] ?? [], page < pages.length ? { link: `<${following.href}>; rel="next"` } : {});
  };

/** GitLab, as far as it answers these, by method and path. */
const adapterFor = (answers: Readonly<Record<string, unknown>>) => {
  const { asked, http } = answering({
    answers,
    missing: { message: "404 Not found" },
    addressOf: ({ pathname }) => pathname.replace("/api/v4/projects/acme%2Fweb%2Fapp", ""),
  });
  const making = makeAdapter().pipe(
    Effect.provideService(HttpClient.HttpClient, http),
    Effect.provideService(Scope.Scope, Scope.makeUnsafe()),
  );
  return { asked, adapter: Effect.runSync(making) };
};

const APP = {
  address: "https://git.acme.dev",
  token: Redacted.make("secret"),
  username: null,
  repository: "acme/web/app",
};
/** By their first letter, so that each has another ID. */
const idOf = (username: string) => username.charCodeAt(0);
const user = (username: string) => ({ id: idOf(username), username, name: username.toUpperCase(), avatar_url: null });
const PAGE = "https://git.acme.dev/acme/web/app/-/merge_requests/5";

// What GitLab has nothing to say of is `null` here, as it is in its answers.
const merge = {
  iid: 5,
  web_url: PAGE,
  title: "Draft: Faster",
  description: null,
  state: "opened",
  draft: true,
  author: user("ann"),
  labels: ["perf"],
  reviewers: [user("bob")],
  created_at: "2026-01-01T10:00:00Z",
  updated_at: "2026-01-02T10:00:00Z",
  source_branch: "faster",
  target_branch: "main",
  sha: "abc",
  has_conflicts: false,
  detailed_merge_status: "not_approved",
  changes_count: "3",
  head_pipeline: { id: 70, project_id: null, status: "failed", web_url: "https://git.acme.dev/p/70" },
};
const job = (id: number, status: string, more: object = {}) => ({
  id,
  name: `job ${id}`,
  stage: "test",
  status,
  allow_failure: false,
  duration: 1.5,
  started_at: "2026-01-01T10:00:00Z",
  web_url: `https://git.acme.dev/j/${id}`,
  ...more,
});
const note = (id: number, more: object = {}) => ({
  id,
  author: user("bob"),
  body: `said ${id}`,
  created_at: `2026-01-01T1${id}:00:00Z`,
  system: false,
  resolvable: false,
  position: null,
  ...more,
});
const position = { new_path: "a.ts", old_path: "a.ts", new_line: 7, old_line: null, head_sha: "older" };

const answers = {
  "GET /merge_requests/5": merge,
  "GET /merge_requests/5/approvals": {
    approvals_left: 1,
    approved_by: [{ user: user("eve"), approved_at: "2026-01-01T19:00:00Z" }],
  },
  "GET /pipelines/70/jobs": [
    job(1, "success"),
    job(2, "failed", { allow_failure: true }),
    job(3, "manual", { allow_failure: true, duration: null, started_at: null }),
    job(4, "running", { duration: null }),
  ],
  "GET /merge_requests/5/discussions": [
    { id: "d1", individual_note: true, notes: [note(1), note(2, { system: true, body: "added a commit" })] },
    {
      id: "d2",
      individual_note: false,
      notes: [
        note(3, { position, resolvable: true, resolved: false }),
        note(4, { position, resolvable: true, resolved: false, author: null }),
      ],
    },
  ],
};

it.live("reads a merge request with its pipeline and discussions, without what GitLab noted itself", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor(answers);
    const read = yield* adapter.code.pull({ ...APP, number: 5 });
    expect(read).toMatchObject({
      number: 5,
      state: "draft",
      body: "",
      head: "faster",
      base: "main",
      reviewed: "required",
      reviewers: [{ login: "bob", name: "BOB" }],
      merging: "blocked",
      files: 3,
    });
    expect(read.checks.at(-1)).toMatchObject({ name: "Pipeline", run: 70 });
    expect(read.checks.map(({ name, state, took, hasLog }) => [name, state, took, hasLog])).toEqual([
      ["job 1", "success", 1500, true],
      // It may fail.
      ["job 2", "neutral", 1500, true],
      ["job 3", "skipped", null, false],
      ["job 4", "pending", null, true],
      // None of the jobs says why the whole failed.
      ["Pipeline", "failure", null, false],
    ]);
    expect(read.entries).toMatchObject([
      { _tag: "Said", comment: { id: "1", body: "said 1", url: `${PAGE}#note_1` } },
      {
        _tag: "Discussion",
        id: "d2",
        path: "a.ts",
        line: 7,
        side: "new",
        isResolved: false,
        isOutdated: true,
        comments: [{ id: "3" }, { id: "4", author: null }],
      },
      { _tag: "Reviewed", verdict: "approved", comment: { author: { login: "eve" } } },
    ]);
  }),
);

it.live("settles a discussion, and opens it again", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({ "PUT /merge_requests/5/discussions/d2": { id: "d2", notes: [] } });
    const at = { ...APP, number: 5 };
    yield* adapter.code.resolve(at, { discussion: "d2", isResolved: true });
    yield* adapter.code.resolve(at, { discussion: "d2", isResolved: false });
    expect(asked.map(({ json }) => json)).toEqual([{ resolved: true }, { resolved: false }]);
  }),
);

it.live("counts the lines of files, and says of a long one only that it is there", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      "GET /merge_requests/5": { ...merge, diff_refs: { base_sha: "ba5e", start_sha: "57a7", head_sha: "4ead" } },
      "GET /merge_requests/5/diffs": [
        { new_path: "b.ts", old_path: "a.ts", renamed_file: true, diff: "@@ -1,2 +1,2 @@\n-one\n+two\n+three\n same" },
        { new_path: "big.ts", old_path: "big.ts", new_file: true, too_large: true, diff: "" },
        {
          new_path: "old.ts",
          old_path: "old.ts",
          deleted_file: true,
          diff: "@@ -1 +0,0 @@\n-one",
          generated_file: true,
        },
      ],
    });
    const before = "ba5e";
    expect(yield* adapter.code.files({ ...APP, number: 5 })).toEqual([
      expect.objectContaining({ path: "b.ts", from: "a.ts", kind: "Renamed", added: 2, removed: 1, before }),
      { path: "big.ts", from: null, kind: "Added", added: null, removed: null, patch: null, commit: "4ead", before },
      // That of the merge base still has it.
      expect.objectContaining({ path: "old.ts", kind: "Deleted", commit: "ba5e", folds: "generated" }),
    ]);
  }),
);

it.live("starts at the original merge base and pairs successive heads across pages, even after a force push", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      "GET /merge_requests/5/versions": inPages(
        [{ head_commit_sha: "aaa", base_commit_sha: "new-base", created_at: "2026-01-03T10:00:00Z" }],
        [
          { head_commit_sha: "bbb", base_commit_sha: "base", created_at: "2026-01-02T10:00:00Z" },
          { head_commit_sha: "aaa", base_commit_sha: "base", created_at: "2026-01-01T10:00:00Z" },
        ],
      ),
    });

    expect(yield* adapter.code.pushes({ ...APP, number: 5 })).toEqual([
      { before: "base", after: "aaa", at: Date.parse("2026-01-01T10:00:00Z"), title: "Version 1" },
      { before: "aaa", after: "bbb", at: Date.parse("2026-01-02T10:00:00Z"), title: "Version 2" },
      { before: "bbb", after: "aaa", at: Date.parse("2026-01-03T10:00:00Z"), title: "Version 3" },
    ]);
  }),
);

it.live("compares the two trees directly and keeps partial results when GitLab times out", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /repository/compare": {
        compare_timeout: true,
        diffs: [
          { new_path: "old.ts", old_path: "old.ts", deleted_file: true, diff: "@@ -1 +0,0 @@\n-one" },
          { new_path: "new.ts", old_path: "new.ts", new_file: true, diff: "@@ -0,0 +1 @@\n+one" },
        ],
      },
    });

    const result = yield* adapter.code.compare({ ...APP, number: 5 }, { before: "bbb", after: "aaa" });
    expect(asked[0]?.query).toMatchObject({ from: "bbb", to: "aaa", straight: "true" });
    expect(result).toMatchObject({
      isCut: true,
      files: [
        { path: "old.ts", kind: "Deleted", removed: 1, commit: "bbb" },
        { path: "new.ts", kind: "Added", added: 1, commit: "aaa" },
      ],
    });
  }),
);

const COMMIT = "73a1f85a7c0de0000000000000000000000000ff";
const aCommit = {
  id: COMMIT,
  short_id: "73a1f85a",
  title: "Fix login",
  message: "Fix login\n\nIt was broken.\n",
  author_name: "Ann Lee",
  author_email: "ann@acme.dev",
  authored_date: "2026-01-01T10:00:00Z",
  committed_date: "2026-01-02T10:00:00Z",
  web_url: `https://git.acme.dev/acme/web/app/-/commit/${COMMIT}`,
  stats: { additions: 2, deletions: 1, total: 3 },
};

it.live("reads a commit and its files, and says when there are more than it takes", () =>
  Effect.gen(function* () {
    const changed = { new_path: "a.ts", old_path: "a.ts", diff: "@@ -1 +1,2 @@\n-one\n+two\n+three" };
    const read = (files: ReadonlyArray<object>) =>
      adapterFor({
        "GET /repository/commits/73a1f85a": aCommit,
        "GET /repository/commits/73a1f85a/diff": files,
      }).adapter.code.commit({ ...APP, commit: "73a1f85a" });
    expect(yield* read([changed])).toEqual({
      id: COMMIT,
      url: aCommit.web_url,
      title: "Fix login",
      body: "It was broken.",
      author: { login: "Ann Lee", name: null, avatarUrl: null, isBot: false },
      at: Date.parse("2026-01-02T10:00:00Z"),
      added: 2,
      removed: 1,
      files: [
        { path: "a.ts", from: null, kind: "Modified", added: 2, removed: 1, patch: changed.diff, commit: COMMIT },
      ],
      isCut: false,
    });
    const many = yield* read(Array.from({ length: 501 }, (_, index) => ({ ...changed, new_path: `${index}.ts` })));
    expect([many.files.length, many.isCut]).toEqual([500, true]);
  }),
);

it.live("does not say that there are no checks when it was asked too much for them", () =>
  Effect.gen(function* () {
    const route = Object.keys(answers).find((one) => one.endsWith("/jobs")) ?? "";
    const reading = (answer: Reply) =>
      adapterFor({ ...answers, [route]: answer }).adapter.code.pull({ ...APP, number: 5 });
    expect((yield* Effect.flip(reading(refusal(429)))).reason._tag).toBe("Busy");
    // Those of a fork that the account may not see.
    expect(yield* reading(refusal(404))).toMatchObject({ number: 5 });
  }),
);

it.live("reads the output of a job without its colors and marks", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      "GET /jobs/1/trace":
        "section_start:1:build\r\u001B[0Kbuild\n\u001B[32;1mok\u001B[0m\r\nsection_end:2:build\r\u001B[0K",
    });
    const { lines } = yield* adapter.code.checkLog(APP, "1", { room: 1000 });
    expect(lines.map(({ text }) => text)).toEqual(["build", "ok", ""]);
  }),
);

it.live("shows where a job failed, and not what its runner did afterwards", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      "GET /jobs/1/trace": [
        "section_start:1:step_script\r\u001B[0K$ make",
        "it broke",
        "section_end:2:step_script\r\u001B[0Ksection_start:2:upload_artifacts_on_failure[collapsed=true]\r\u001B[0KUploading",
        ...Array.from({ length: 100 }, (_, index) => `artifact ${index}`),
        "section_end:3:upload_artifacts_on_failure\r\u001B[0K\u001B[31;1mERROR: Job failed: exit code 1",
        "\u001B[0;m",
      ].join("\n"),
    });
    const { shows, lines } = yield* adapter.code.checkLog(APP, "1", { room: 1000 });
    expect(shows).toBe("failure");
    expect(lines.map(({ text }) => text)).toEqual(["$ make", "it broke", "ERROR: Job failed: exit code 1", ""]);
  }),
);

it.live("says what the token may do in a project, by its own membership or that of its group", () =>
  Effect.gen(function* () {
    const cases = [
      [{ project_access: { access_level: 30 }, group_access: null }, "write"],
      [{ project_access: { access_level: 20 }, group_access: { access_level: 40 } }, "write"],
      [{ project_access: { access_level: 20 }, group_access: null }, "read"],
      // One that everybody can see.
      [{ project_access: null, group_access: null }, "read"],
    ] as const;
    for (const [permissions, access] of cases) {
      const { adapter } = adapterFor({ "GET ": { permissions, archived: false } });
      expect(yield* adapter.access(APP)).toBe(access);
    }
  }),
);

it.live("changes a merge request at once, and leaves it a draft or ready with another title", () =>
  Effect.gen(function* () {
    const route = "PUT /merge_requests/5";
    const { adapter, asked } = adapterFor({
      "GET /merge_requests/5": { ...merge, assignees: [user("ann"), user("dan")] },
      "GET /api/v4/users": (url: URL) => [user(url.searchParams.get("username") ?? "")],
      [route]: { ...merge, reviewers: [user("eve")], assignees: [] },
    });
    const change = (wanted: Parameters<typeof adapter.code.update>[1]) =>
      adapter.code.update({ ...APP, number: 5 }, wanted);
    const now = yield* change({
      state: "closed",
      labels: { add: ["e2e"], remove: ["perf"] },
      reviewers: { add: ["eve"], remove: ["Bob"] },
      assignees: { add: [], remove: ["ann", "dan"] },
    });
    yield* change({ title: "Slower" });
    yield* change({ isDraft: false });
    yield* change({ title: "Draft: Slower", isDraft: false });
    yield* change({ body: "" });
    expect(asked.filter((one) => one.route === route).map(({ json }) => json)).toEqual([
      {
        state_event: "close",
        add_labels: ["e2e"],
        remove_labels: ["perf"],
        reviewer_ids: [idOf("eve")],
        assignee_ids: [0],
      },
      { title: "Draft: Slower" },
      { title: "Faster" },
      { title: "Slower" },
      { description: "" },
    ]);
    expect(now).toMatchObject({ number: 5, reviewers: [{ login: "eve" }], assignees: [] });
  }),
);

it.live("changes nothing that is otherwise by now than who wants to has seen", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /merge_requests/5": { ...merge, title: "Draft: Faster", description: "One\r\ntwo", sha: "abc" },
      "PUT /merge_requests/5": merge,
    });
    const at = { ...APP, number: 5 };
    const wanted = { body: "Three" };
    for (const was of [{ body: "One" }, { title: "Faster" }, { commit: "abd" }]) {
      expect(yield* Effect.flip(adapter.code.update(at, { ...wanted, was }))).toMatchObject({
        reason: { _tag: "Changed" },
      });
    }
    expect(yield* Effect.flip(adapter.code.rerun(at, undefined, { commit: "abd" }))).toMatchObject({
      reason: { _tag: "Changed" },
    });
    expect(asked.map(({ route }) => route)).not.toContain("PUT /merge_requests/5");
    // A line break is the same however a host writes it.
    yield* adapter.code.update(at, { ...wanted, was: { title: "Draft: Faster", body: "One\ntwo", commit: "abc" } });
    expect(asked.at(-1)?.json).toEqual({ description: "Three" });
  }),
);

/** Asks for a review by Eve, where GitLab finds these people by her name. */
const changing = (found: ReadonlyArray<unknown>) =>
  Effect.flip(
    adapterFor({
      "GET /merge_requests/5": merge,
      "GET /api/v4/users": found,
      "PUT /merge_requests/5": merge,
    }).adapter.code.update({ ...APP, number: 5 }, { reviewers: { add: ["eve"], remove: [] } }),
  );

it.live("says whom GitLab does not know, and whom it left out", () =>
  Effect.gen(function* () {
    expect((yield* changing([])).message).toContain("nobody called eve");
    expect((yield* changing([user("eve")])).message).toContain("did not take eve as reviewer");
  }),
);

it.live("opens a draft as GitLab knows one, and lists merged ones among those that are over", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET ": { default_branch: "trunk" },
      "POST /merge_requests": merge,
      "GET /merge_requests": [merge, { ...merge, iid: 4, state: "merged" }],
    });
    yield* adapter.code.openPull(APP, {
      title: "Faster",
      body: "",
      head: "faster",
      base: undefined,
      isDraft: true,
      isStacked: true,
    });
    expect(JSON.parse(asked.at(-1)?.body ?? "")).toMatchObject({
      title: "Draft: Faster",
      source_branch: "faster",
      target_branch: "trunk",
    });
    const over = yield* adapter.code.pulls(APP, { state: "closed" });
    expect(over.map(({ number, state }) => [number, state])).toEqual([[4, "merged"]]);
  }),
);

it("reads the addresses of its pages, with groups in groups", () => {
  const { pages } = adapterFor({}).adapter.forge;
  const [aPull, anIssue] = [
    { repository: "acme/web/app", kind: "pull", number: 5, isOfChanges: false },
    { repository: "acme/app", kind: "issue", number: 3, isOfChanges: false },
  ];
  for (const [path, item] of [
    ["/acme/web/app/-/merge_requests/5", aPull],
    ["/acme/web/app/-/merge_requests/5/diffs", { ...aPull, isOfChanges: true }],
    ["/acme/web/app/-/merge_requests/5/commits", aPull],
    ["/acme/web/app/merge_requests/5", aPull],
    ["/acme/app/-/issues/3", anIssue],
    ["/acme/app/-/work_items/3", anIssue],
    ["/acme/app/-/pipelines/3", undefined],
    ["/acme/app/-/merge_requests", undefined],
    ["/acme/app/-/merge_requests/new", undefined],
  ] as const) {
    expect([path, itemOn(pages, path)]).toEqual([path, item]);
  }
});

it.live("reads a file as it is with a commit", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({ "GET /repository/files/src%2Fa%20b.ts/raw": "one\n" });
    const at = { ...APP, commit: "73a1f85a", path: "src/a b.ts" };
    expect(yield* adapter.code.file(at)).toEqual({ _tag: "Text", text: "one\n" });
    expect(asked[0]).toMatchObject({ query: { ref: "73a1f85a" }, authorization: "Bearer secret" });
    expect(yield* Effect.flip(adapter.code.file({ ...at, path: "b.ts" }))).toMatchObject({
      reason: { _tag: "Missing" },
    });
  }),
);

it("reads the addresses of commits", () => {
  const { commits = [] } = adapterFor({}).adapter.forge;
  const commit = { repository: "acme/web/app", commit: "73a1f85a", pull: undefined };
  for (const [path, found] of [
    ["/acme/web/app/-/commit/73a1f85a", commit],
    [`/acme/web/app/-/commit/${COMMIT}`, { ...commit, commit: COMMIT }],
    ["/acme/web/app/commit/73a1f85a", commit],
    ["/acme/web/app/-/commit/main", undefined],
    ["/acme/web/app/-/commits/73a1f85a", undefined],
    ["/acme/web/app/-/tree/73a1f85a", undefined],
  ] as const) {
    expect([path, commitOn(commits, path)]).toEqual([path, found]);
  }
});

it.live("writes once, also when the answer is lost", () =>
  Effect.gen(function* () {
    const lost = refusal(502);
    const { adapter, asked } = adapterFor({
      "GET ": { default_branch: "trunk" },
      "POST /merge_requests/5/notes": lost,
      "POST /merge_requests/5/discussions/d1/notes": lost,
      "POST /issues/5/notes": lost,
      "POST /merge_requests": lost,
      "PUT /merge_requests/5/merge": lost,
    });
    const at = { ...APP, number: 5, kind: "pull" as const };
    const opened = { title: "Faster", body: "", head: "faster", base: undefined, isDraft: false, isStacked: true };
    const writes = [
      adapter.say(at, { body: "Hello", discussion: undefined }),
      adapter.say(at, { body: "Done", discussion: "d1" }),
      adapter.say({ ...at, kind: "issue" }, { body: "Hello", discussion: undefined }),
      adapter.code.openPull(APP, opened),
      adapter.code.merge(at, { method: "squash", commit: "abc" }),
    ];
    for (const write of writes) {
      const problem = yield* Effect.flip<unknown, ForgeProblem, never>(write);
      expect(problem.reason._tag).toBe("Unavailable");
    }
    expect(asked.map(({ route }) => route).filter((route) => !route.startsWith("GET"))).toEqual([
      "POST /merge_requests/5/notes",
      "POST /merge_requests/5/discussions/d1/notes",
      "POST /issues/5/notes",
      "POST /merge_requests",
      "PUT /merge_requests/5/merge",
    ]);
  }),
);

it.live(
  "begins a discussion at the last of some lines, by their numbers before and after the changes, or about a file",
  () =>
    Effect.gen(function* () {
      const { adapter, asked } = adapterFor({
        "GET /merge_requests/5": { ...merge, diff_refs: { base_sha: "base", start_sha: "start", head_sha: "abc" } },
        "POST /merge_requests/5/discussions": reply(201, { id: "d9", individual_note: false, notes: [note(9)] }),
      });
      const file = { commit: "abc", path: "seasons.ts", from: "season.ts" };
      const place = { ...file, _tag: "Lines" } as const;
      const at = { ...APP, number: 5 };
      for (const last of [
        { side: "new", number: 6, before: 5 },
        { side: "new", number: 7, before: null },
        { side: "old", number: 4, before: null },
      ] as const) {
        const said = yield* adapter.code.discuss(at, { body: "Why?", code: { ...place, first: last, last } });
        expect(said).toMatchObject({ id: "9", url: `${PAGE}#note_9` });
      }
      yield* adapter.code.discuss(at, { body: "Split it", code: { ...file, _tag: "File" } });
      const spot = { x: 120, y: 340, width: 900, height: 600 };
      for (const side of ["new", "old"] as const) {
        yield* adapter.code.discuss(at, {
          body: "A ferry?",
          code: { ...file, _tag: "Place", place: { side, ...spot } },
        });
      }
      const about = {
        position_type: "text",
        base_sha: "base",
        start_sha: "start",
        head_sha: "abc",
        old_path: "season.ts",
        new_path: "seasons.ts",
      };
      expect(asked.flatMap(({ route, body }) => (route.startsWith("POST") ? [JSON.parse(body)] : []))).toEqual([
        { body: "Why?", position: { ...about, new_line: 6, old_line: 5 } },
        { body: "Why?", position: { ...about, new_line: 7 } },
        { body: "Why?", position: { ...about, old_line: 4 } },
        { body: "Split it", position: { ...about, position_type: "file" } },
        { body: "A ferry?", position: { ...about, position_type: "image", ...spot } },
        // GitLab has places only in the picture as it is with the changes.
        {
          body: "At 120, 340 of 900 × 600 px in the old picture\n\nA ferry?",
          position: { ...about, position_type: "file" },
        },
      ]);
    }),
);

const lineAt = (side: "old" | "new", number: number, before: number | null = null) => ({ side, number, before });
const about = (first: CodeLines["first"], last: CodeLines["last"], commit = "abc") => ({
  body: "Why?",
  code: { _tag: "Lines", commit, path: "seasons.ts", from: "season.ts", first, last } as const,
});
/** A line as GitLab names it, by the path after the changes. */
const lineCode = (place: string) => `ccc2b1a99f6751161db7ad259efdbde223697ca9_${place}`;

it.live("says of several lines where they begin and end, also of unchanged ones and far from a change", () =>
  Effect.gen(function* () {
    const diff = [
      "@@ -4,4 +4,5 @@ seasons",
      " spring",
      "-summer",
      "+summer, longer",
      "+autumn",
      " winter",
      " end",
      "@@ -40,3 +41,2 @@",
      " a",
      "-b",
      " c",
      "",
    ].join("\n");
    const { adapter, asked } = adapterFor({
      "GET /merge_requests/5": { ...merge, diff_refs: { base_sha: "base", start_sha: "start", head_sha: "abc" } },
      "GET /merge_requests/5/diffs": [
        { new_path: "other.ts", old_path: "other.ts", diff: "@@ -1 +1 @@\n-a\n+b\n" },
        { new_path: "seasons.ts", old_path: "season.ts", renamed_file: true, diff },
      ],
      "POST /merge_requests/5/discussions": reply(201, { id: "d9", individual_note: false, notes: [note(9)] }),
    });
    const at = { ...APP, number: 5 };
    const comments = [
      // The last one is unchanged, and was cut from what the app remembers of a long choice.
      about(lineAt("old", 5), lineAt("new", 7)),
      about(lineAt("new", 5), lineAt("new", 6)),
      about(lineAt("new", 20), lineAt("old", 60)),
      // Written at other changes than GitLab has now.
      about(lineAt("new", 5), lineAt("new", 6), "older"),
    ];
    yield* adapter.code.review(at, { verdict: "comment", body: "", commit: "abc", comments });
    yield* adapter.code.discuss(at, about(lineAt("new", 5), lineAt("new", 6)));

    const added = {
      new_line: 6,
      line_range: {
        start: { line_code: lineCode("6_5"), type: "new", new_line: 5 },
        end: { line_code: lineCode("6_6"), type: "new", new_line: 6 },
      },
    };
    const sent = asked.flatMap(({ route, body }) => (route.startsWith("POST") ? [JSON.parse(body).position] : []));
    const sides = {
      position_type: "text",
      base_sha: "base",
      start_sha: "start",
      head_sha: "abc",
      old_path: "season.ts",
      new_path: "seasons.ts",
    };
    expect(sent).toEqual([
      {
        ...sides,
        old_line: 6,
        new_line: 7,
        line_range: {
          start: { line_code: lineCode("5_5"), type: "old", old_line: 5 },
          end: { line_code: lineCode("6_7"), old_line: 6, new_line: 7 },
        },
      },
      { ...sides, ...added },
      {
        ...sides,
        old_line: 60,
        new_line: 60,
        line_range: {
          start: { line_code: lineCode("19_20"), old_line: 19, new_line: 20 },
          end: { line_code: lineCode("60_60"), old_line: 60, new_line: 60 },
        },
      },
      { ...sides, head_sha: "older", new_line: 6 },
      { ...sides, ...added },
    ]);
    // Once for a review, however many comments it has.
    expect(asked.filter(({ route }) => route.startsWith("GET") && route.includes("/diffs"))).toHaveLength(2);
  }),
);

it.live("asks again for what it only reads, but not a host that was asked too much", () =>
  Effect.gen(function* () {
    const reading = adapterFor({ "GET ": refusal(502) });
    yield* Effect.flip(reading.adapter.access(APP));
    expect(reading.asked.length).toBeGreaterThan(1);
    const busy = adapterFor({ "GET ": refusal(429, { "retry-after": "60" }) });
    const problem = yield* Effect.flip(busy.adapter.access(APP));
    expect(problem).toMatchObject({ reason: { _tag: "Busy" }, wait: 60_000 });
    expect(busy.asked).toHaveLength(1);
  }),
);

it.live("says that GitLab refused what it does not merge now", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({ "PUT /merge_requests/5/merge": refusal(405) });
    const problem = yield* Effect.flip(adapter.code.merge({ ...APP, number: 5 }, { method: "squash", commit: "abc" }));
    expect(problem).toMatchObject({ reason: { _tag: "Refused" }, message: expect.stringContaining("405") });
    expect(asked.at(-1)?.json).toMatchObject({ sha: "abc" });
  }),
);

it.live("lists those that are over also where most that changed last are open", () =>
  Effect.gen(function* () {
    const [open, over] = [merge, { ...merge, state: "merged" }].map((one) =>
      Array.from({ length: 60 }, (_none, index) => ({ ...one, iid: index + 1 })),
    );
    const { adapter } = adapterFor({ "GET /merge_requests": inPages(open ?? [], over ?? []) });
    const listed = yield* adapter.code.pulls(APP, { state: "closed" });
    expect(listed).toHaveLength(50);
    expect(new Set(listed.map(({ state }) => state))).toEqual(new Set(["merged"]));
  }),
);

it.live("finds by a branch only what comes from the repository itself, and not from a fork", () =>
  Effect.gen(function* () {
    const own = { ...merge, source_project_id: 1, target_project_id: 1 };
    const { adapter } = adapterFor({ "GET /merge_requests": [{ ...own, iid: 9, source_project_id: 2 }, own] });
    const numbers = (search: { readonly head?: string }) =>
      Effect.map(adapter.code.pulls(APP, { state: "open", ...search }), (all) => all.map(({ number }) => number));
    expect(yield* numbers({ head: "faster" })).toEqual([5]);
    expect(yield* numbers({})).toEqual([9, 5]);
  }),
);

it.live("lets one choose to squash only where the project does, and first as its settings say", () =>
  Effect.gen(function* () {
    const allowed = Effect.fnUntraced(function* (project: unknown, squashes: boolean) {
      const { adapter } = adapterFor({
        ...answers,
        "GET ": project,
        "GET /merge_requests/5": { ...merge, squash_on_merge: squashes },
      });
      const { methods, areMethodsGuessed = false } = yield* adapter.code.pull({ ...APP, number: 5 });
      return areMethodsGuessed ? [...methods, "?"] : methods;
    });
    expect(yield* allowed({ squash_option: "always" }, true)).toEqual(["squash"]);
    expect(yield* allowed({ squash_option: "never" }, false)).toEqual(["merge"]);
    expect(yield* allowed({ squash_option: "default_on" }, true)).toEqual(["squash", "merge"]);
    expect(yield* allowed({ squash_option: "default_off" }, false)).toEqual(["merge", "squash"]);
    expect(yield* allowed({}, false)).toEqual(["merge", "squash", "?"]);
    expect(yield* allowed(refusal(403), false)).toEqual(["merge", "squash", "?"]);
  }),
);

it.live("knows people by the ID that stays, and takes nobody for a bot by their name", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      ...answers,
      "GET /merge_requests/5": { ...merge, author: user("tide-bot") },
      "GET /api/v4/users": [user("ann")],
      "GET /api/v4/users/97": { ...user("ann"), bot: false, public_email: "ann@acme.dev" },
      "GET /api/v4/users/98": { ...user("bob"), bot: false, public_email: "" },
    });
    expect(yield* adapter.people.confirmedAddress(APP, "97")).toBe("ann@acme.dev");
    expect(yield* adapter.people.confirmedAddress(APP, "98")).toBeUndefined();
    const { author } = yield* adapter.code.pull({ ...APP, number: 5 });
    // The guess is for the picture alone.
    expect(author).toMatchObject({ isBot: true, known: { id: String(idOf("tide-bot")) } });
    expect(author?.known).not.toHaveProperty("isBot");
    const ann = { id: "97", handle: "ann", name: "ANN" };
    expect(yield* adapter.people.search(APP, "an")).toEqual([ann]);
    expect(asked.at(-1)?.query).toMatchObject({ search: "an" });
    expect(yield* adapter.people.lookUp(APP, "97")).toEqual({ ...ann, isBot: false });
  }),
);

it.live("lists the merge requests that the person has to do with, wherever they are", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({
      "GET /api/v4/user": user("ann"),
      "GET /api/v4/merge_requests": ({ searchParams }: URL) => {
        const reviewer = searchParams.get("reviewer_id");
        return reviewer === String(idOf("ann"))
          ? [{ ...merge, iid: 1, references: { full: "acme/web/app!1" }, author: user("bob") }]
          : searchParams.get("scope") === "created_by_me"
            ? [{ ...merge, iid: 2, references: { full: "acme/api!2" }, detailed_merge_status: "mergeable" }]
            : [];
      },
    });
    const { items: mine } = yield* adapter.code.mine(APP);
    expect(
      mine.map(({ repository, number, why, merging, author }) => [repository, number, why, merging, author?.login]),
    ).toEqual([
      ["acme/web/app", 1, "asked", "blocked", "bob"],
      ["acme/api", 2, "own", "possible", undefined],
    ]);
  }),
);

it.live("reads the jobs of a pipeline once it is over only once, until it runs again, and for each token", () =>
  Effect.gen(function* () {
    const pipeline = { id: 70, project_id: 7, status: "success", updated_at: "2026-01-02T10:00:00Z" };
    const now = { pipeline };
    const jobs = "GET /api/v4/projects/7/pipelines/70/jobs";
    const { adapter, asked } = adapterFor({
      "GET /merge_requests/5": () => ({ ...merge, head_pipeline: now.pipeline }),
      "GET /merge_requests/5/discussions": [],
      "GET /merge_requests/5/approvals": {},
      [jobs]: () => [job(1, now.pipeline.status)],
    });
    const read = (token = "secret") => adapter.code.pull({ ...APP, token: Redacted.make(token), number: 5 });
    const timesRead = () => asked.filter(({ route }) => route === jobs).length;
    const times: Array<number> = [];
    for (const [next, token] of [
      [pipeline, "secret"],
      [pipeline, "secret"],
      [pipeline, "another"],
      [{ ...pipeline, status: "running" }, "secret"],
      [{ ...pipeline, status: "running" }, "secret"],
      [{ ...pipeline, updated_at: "2026-01-02T10:05:00Z" }, "secret"],
    ] as const) {
      now.pipeline = next;
      const { checks } = yield* read(token);
      expect(checks).toMatchObject([{ state: next.status === "running" ? "pending" : "success" }]);
      times.push(timesRead());
    }
    expect(times).toEqual([1, 1, 2, 3, 4, 5]);
  }),
);

it.live("lists the open issues of the person, wherever they are", () =>
  Effect.gen(function* () {
    const issue = { ...merge, state: "opened", assignees: [user("ann")] };
    const { adapter, asked } = adapterFor({
      "GET /api/v4/issues": ({ searchParams }: URL) =>
        searchParams.get("scope") === "assigned_to_me"
          ? [{ ...issue, iid: 1, references: { full: "acme/web/app#1" } }]
          : [{ ...issue, iid: 2, references: { full: "acme/api#2" } }],
    });
    const { items } = yield* adapter.issues.mine(APP);
    expect(items.map(({ repository, number, why, state }) => [repository, number, why, state])).toEqual([
      ["acme/web/app", 1, "assigned", "open"],
      ["acme/api", 2, "own", "open"],
    ]);
    expect(asked.every(({ query }) => query["state"] === "opened")).toBe(true);
  }),
);

it.live("names the file in a comment where GitLab is too old to have discussions about files", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /merge_requests/5": { ...merge, diff_refs: { base_sha: "b", start_sha: "s", head_sha: "abc" } },
      "POST /merge_requests/5/discussions": reply(400, {
        error: "position[position_type] does not have a valid value",
      }),
      "POST /merge_requests/5/notes": note(8),
    });
    const code = { _tag: "File", commit: "abc", path: "logo.png", from: null } as const;
    const said = yield* adapter.code.discuss({ ...APP, number: 5 }, { body: "Too blue", code });
    expect(said.id).toBe("8");
    expect(asked.at(-1)?.json).toEqual({ body: "`logo.png`:\n\nToo blue" });
  }),
);

it.live("reads a discussion about a file as one, and never as outdated", () =>
  Effect.gen(function* () {
    const onFile = { position_type: "file", new_path: "logo.png", old_path: "logo.png", head_sha: "older" };
    const { adapter } = adapterFor({
      ...answers,
      "GET /merge_requests/5/discussions": [
        { id: "d3", individual_note: false, notes: [note(3, { position: onFile, resolvable: true, resolved: false })] },
      ],
    });
    const { entries } = yield* adapter.code.pull({ ...APP, number: 5 });
    expect(entries[0]).toMatchObject({ path: "logo.png", line: null, isOnFile: true, isOutdated: false });
  }),
);

it.live("reads where in a picture a discussion is, by GitLab's pixels or by words", () =>
  Effect.gen(function* () {
    const at = { new_path: "map.png", old_path: "map.png", new_line: null, old_line: null, head_sha: "older" };
    const inPicture = { ...at, position_type: "image", x: 120.4, y: 339.6, width: 900, height: 600 };
    const begun = (id: number, more: object) => ({ id: `d${id}`, individual_note: false, notes: [note(id, more)] });
    const words = "At 120, 340 of 900 × 600 px in the old picture\n\nA ferry?";
    const { adapter } = adapterFor({
      ...answers,
      "GET /merge_requests/5/discussions": [
        begun(3, { position: inPicture }),
        begun(4, { position: { ...at, position_type: "file" }, body: words }),
        begun(5, { position: { ...inPicture, x: null } }),
      ],
    });
    const { entries } = yield* adapter.code.pull({ ...APP, number: 5 });
    const place = { x: 120, y: 340, width: 900, height: 600 };
    expect(entries.slice(0, 3)).toMatchObject([
      { path: "map.png", isOnFile: true, isOutdated: true, place: { side: "new", ...place } },
      { path: "map.png", isOnFile: true, isOutdated: false, side: "old", place: { side: "old", ...place } },
      { path: "map.png", isOnFile: true, line: null },
    ]);
    expect(entries[2]).not.toHaveProperty("place");
  }),
);

it.live("reviews part by part, the approval of the commit first, and says which part GitLab did not take", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /merge_requests/5": { ...merge, diff_refs: { base_sha: "b", start_sha: "s", head_sha: "abc" } },
      "GET /api/v4/user": user("ann"),
      "POST /merge_requests/5/approve": {},
      "POST /merge_requests/5/notes": note(8),
      "POST /merge_requests/5/discussions": refusal(400),
    });
    const line = { side: "new", number: 7, before: null } as const;
    const code = { _tag: "Lines", commit: "abc", path: "a.ts", from: null, first: line, last: line } as const;
    const review = {
      verdict: "approve",
      body: "Good",
      commit: "abc",
      comments: [{ body: "But why?", code }],
    } as const;
    const at = { ...APP, number: 5 };
    const done = yield* adapter.code.review(at, review);
    expect(done).toEqual({
      url: `${PAGE}#note_8`,
      ids: ["approval:ann", "8"],
      refused: [expect.stringContaining("a.ts:7: GitLab refused")],
      left: { body: false, comments: [0] },
    });
    const written = asked.filter(({ route }) => route.startsWith("POST"));
    expect(written.map(({ route }) => route.split("/").at(-1))).toEqual(["approve", "notes", "discussions"]);
    expect(written[0]?.json).toMatchObject({ sha: "abc" });

    const count = asked.length;
    const refused = yield* Effect.flip(adapter.code.review(at, { ...review, verdict: "requestChanges" }));
    expect(refused).toMatchObject({ reason: { _tag: "Refused" }, detail: expect.stringContaining("`comment`") });
    expect(asked).toHaveLength(count);
  }),
);

it.live("says nothing where the approval is refused, as for another commit", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /merge_requests/5": merge,
      "POST /merge_requests/5/approve": refusal(409),
      "POST /merge_requests/5/notes": note(8),
    });
    const review = { verdict: "approve", body: "Good", commit: "old", comments: [] } as const;
    const refused = yield* Effect.flip(adapter.code.review({ ...APP, number: 5 }, review));
    expect(refused).toMatchObject({ reason: { _tag: "Refused" } });
    expect(asked.map(({ route }) => route)).not.toContain("POST /merge_requests/5/notes");
  }),
);

it.live("runs what failed in the pipeline again, or one job", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      ...answers,
      "GET /pipelines/70/jobs": [job(1, "success"), job(2, "failed"), job(3, "canceled")],
      "POST /pipelines/70/retry": {},
      "POST /jobs/1/retry": job(4, "pending"),
    });
    const at = { ...APP, number: 5 };
    expect(yield* adapter.code.rerun(at, undefined)).toEqual(["job 2", "job 3"]);
    expect(yield* adapter.code.rerun(at, "1")).toEqual(["job 1"]);
    expect(asked.map(({ route }) => route).filter((route) => route.startsWith("POST"))).toEqual([
      "POST /pipelines/70/retry",
      "POST /jobs/1/retry",
    ]);
    expect(yield* Effect.flip(adapter.code.rerun(at, "9"))).toMatchObject({ reason: { _tag: "Refused" } });
  }),
);

it.live("finds by words and by whose it is, and creates an issue with all at once", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /api/v4/user": user("ann"),
      "GET /api/v4/users": (url: URL) => [user(url.searchParams.get("username") ?? "")],
      "GET /merge_requests": [merge],
      "GET /issues": [],
      "POST /issues": { iid: 3, web_url: "https://git.acme.dev/i/3", labels: ["sea"], assignees: [user("bob")] },
    });
    yield* adapter.code.pulls(APP, { state: "open", text: "fast", isMine: true, awaitsMe: true });
    yield* adapter.issues.list(APP, { state: "open", text: "tides", isMine: true });
    const queries = new Map(asked.map(({ route, query }) => [route, query]));
    expect(queries.get("GET /merge_requests")).toMatchObject({
      search: "fast",
      scope: "created_by_me",
      reviewer_id: String(idOf("ann")),
    });
    expect(queries.get("GET /issues")).toMatchObject({ search: "tides", scope: "assigned_to_me", state: "opened" });
    const made = yield* adapter.issues.create(APP, {
      title: "Tides",
      body: "High",
      labels: ["sea"],
      assignees: ["bob"],
      type: undefined,
      parent: undefined,
      priority: undefined,
    });
    expect(made).toMatchObject({ number: 3, labels: [{ name: "sea" }], assignees: [{ login: "bob" }] });
    expect(asked.at(-1)?.json).toMatchObject({
      title: "Tides",
      description: "High",
      labels: ["sea"],
      assignee_ids: [idOf("bob")],
    });
  }),
);

it.effect("gives user lookup and merge-request listing separate timeouts when awaitsMe is set", () =>
  Effect.gen(function* () {
    const { http } = answering({
      answers: {
        "GET /api/v4/user": user("ann"),
        "GET /merge_requests": [merge],
      },
      missing: { message: "404 Not found" },
      addressOf: ({ pathname }) => pathname.replace("/api/v4/projects/acme%2Fweb%2Fapp", ""),
    });
    const [userStarted, listStarted] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    const [userGate, listGate] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    const slow = HttpClient.mapRequestEffect(http, (request) =>
      Effect.gen(function* () {
        const isUser = request.url.endsWith("/api/v4/user");
        yield* Deferred.succeed(isUser ? userStarted : listStarted, undefined);
        yield* Deferred.await(isUser ? userGate : listGate);
        return request;
      }),
    );
    const adapter = yield* makeAdapter().pipe(Effect.provideService(HttpClient.HttpClient, slow));

    const fiber = yield* Effect.forkChild(adapter.code.pulls(APP, { state: "open", awaitsMe: true }));
    yield* Deferred.await(userStarted);
    yield* TestClock.adjust("20 seconds");
    yield* Deferred.succeed(userGate, undefined);

    yield* Deferred.await(listStarted);
    yield* TestClock.adjust("20 seconds");
    yield* Deferred.succeed(listGate, undefined);

    const found = yield* Fiber.join(fiber);
    expect(found).toHaveLength(1);
    expect(found[0]?.number).toBe(5);
  }),
);

const project = (path: string, visibility: string) => ({
  id: 1,
  path_with_namespace: path,
  web_url: `https://git.acme.dev/${path}`,
  http_url_to_repo: `https://git.acme.dev/${path}.git`,
  visibility,
});
it.live("makes a project of the person or in a group, private unless it is to be public, and forks one", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /api/v4/namespaces/acme%2Fsea": { id: 9, full_path: "acme/sea", kind: "group" },
      "POST /api/v4/projects": project("acme/sea/tides", "public"),
      "POST /fork": project("ann/app", "private"),
    });
    const wanted = { name: "tides", description: "High", isPublic: true };
    expect(yield* adapter.repos.create(APP, { ...wanted, owner: "acme/sea" })).toEqual({
      repository: "acme/sea/tides",
      url: "https://git.acme.dev/acme/sea/tides",
      clone: "https://git.acme.dev/acme/sea/tides.git",
      isPublic: true,
    });
    expect(asked.at(-1)?.form).toEqual({
      name: "tides",
      path: "tides",
      description: "High",
      visibility: "public",
      namespace_id: "9",
    });
    yield* adapter.repos.create(APP, { ...wanted, owner: undefined, isPublic: false });
    expect(asked.at(-1)?.form).toEqual({ name: "tides", path: "tides", description: "High", visibility: "private" });
    expect(yield* adapter.repos.fork(APP, { owner: "sea", name: undefined })).toMatchObject({ repository: "ann/app" });
    expect(asked.at(-1)?.json).toEqual({ namespace_path: "sea" });
  }),
);

it.live("lists the projects that the account works in, the last changed first", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /api/v4/projects": [
        { ...project("acme/sea/tides", "internal"), last_activity_at: "2026-01-02T00:00:00Z" },
        { ...project("ann/app", "public"), last_activity_at: "2026-01-01T00:00:00Z" },
      ],
    });
    expect(yield* adapter.repos.own(APP)).toMatchObject([
      { repository: "acme/sea/tides", isPublic: false, changedAt: Date.UTC(2026, 0, 2) },
      { repository: "ann/app", isPublic: true, clone: "https://git.acme.dev/ann/app.git" },
    ]);
    expect(asked[0]?.query).toMatchObject({
      membership: "true",
      order_by: "last_activity_at",
      sort: "desc",
    });
  }),
);

it.live("makes a release, of the main branch if there is no such tag, and reads the latest one", () =>
  Effect.gen(function* () {
    const release = {
      tag_name: "v1",
      name: "Tides",
      description: "The first",
      released_at: "2026-01-01T10:00:00Z",
      assets: { links: [{ id: 1, name: "app.tar.gz", url: "u" }] },
    };
    const { adapter, asked } = adapterFor({
      "GET ": { default_branch: "trunk" },
      "GET /releases": [release],
      "POST /releases": release,
    });
    const read = {
      tag: "v1",
      title: "Tides",
      url: "https://git.acme.dev/acme/web/app/-/releases/v1",
      notes: "The first",
      isDraft: false,
      isPrerelease: false,
      at: Date.parse("2026-01-01T10:00:00Z"),
      files: ["app.tar.gz"],
    };
    expect(yield* adapter.repos.release(APP, undefined)).toEqual(read);
    const wanted = { tag: "v1", from: undefined, title: undefined, notes: "The first" };
    yield* adapter.repos.createRelease(APP, { ...wanted, isDraft: false, isPrerelease: false });
    expect(asked.at(-1)?.json).toEqual({ tag_name: "v1", ref: "trunk", description: "The first" });
  }),
);

it.live("runs a pipeline with inputs and variables, and reads how it is", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "POST /pipeline": { id: 70, web_url: "https://git.acme.dev/p/70" },
      "GET /pipelines/70": { id: 70, status: "manual", web_url: "https://git.acme.dev/p/70" },
      "GET /pipelines/70/jobs": [
        job(1, "success", { pipeline: { id: 70 }, artifacts_file: { filename: "artifacts.zip", size: 1200 } }),
        job(2, "manual", { started_at: null }),
      ],
    });
    const wanted = { workflow: undefined, ref: "main", inputs: { dry: true }, variables: { TIDE: "high" } };
    expect(yield* adapter.repos.start(APP, wanted)).toEqual({ id: 70, url: "https://git.acme.dev/p/70" });
    expect(asked.at(-1)?.json).toEqual({
      ref: "main",
      inputs: { dry: true },
      variables: [{ key: "TIDE", value: "high" }],
    });
    expect(yield* adapter.repos.run(APP, 70)).toMatchObject({
      state: "waiting",
      jobs: [
        { id: "1", state: "success", hasLog: true, run: 70 },
        { id: "2", state: "waiting", hasLog: false },
      ],
      artifacts: [{ id: "1", name: "job 1", size: 1200 }],
    });
    expect(yield* Effect.flip(adapter.repos.start(APP, { ...wanted, workflow: "release.yml" }))).toMatchObject({
      reason: { _tag: "Refused" },
    });
  }),
);

it.live("finds the pipelines of a branch, and cancels one", () =>
  Effect.gen(function* () {
    const pipeline = { id: 70, status: "running", ref: "main", sha: "abc", web_url: "https://git.acme.dev/p/70" };
    const { adapter, asked } = adapterFor({
      "GET /pipelines": [pipeline],
      "POST /pipelines/70/cancel": pipeline,
    });
    expect(yield* adapter.repos.runs(APP, { commit: undefined, branch: "main" })).toEqual([
      { id: 70, url: pipeline.web_url, workflow: undefined, ref: "main", commit: "abc", state: "pending" },
    ]);
    expect(asked[0]?.query).toMatchObject({ ref: "main" });
    yield* adapter.repos.cancel(APP, 70);
    expect(asked.at(-1)?.route).toBe("POST /pipelines/70/cancel");
  }),
);

it.live("gets what a job has left from where GitLab keeps it, which never sees the token", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /jobs/1/artifacts": reply(302, "", { location: "https://storage.example/1" }),
    });
    yield* Effect.exit(adapter.repos.artifact(APP, "1"));
    expect(asked.map(({ authorization }) => authorization)).toEqual(["Bearer secret", undefined]);
  }),
);

const LIST = "https://git.acme.dev/acme/web/app/-";
const found = (id: number, sign: string) => ({
  id,
  iid: 5,
  web_url: `https://git.acme.dev/${id}`,
  title: "Faster",
  author: user("ann"),
  labels: ["perf"],
  references: { full: `acme/web/app${sign}5` },
});

it.live("reads all of a list by its address, with the filters as the API calls them", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /issues": [found(90, "#")],
      "GET /api/v4/groups/acme%2Fweb/merge_requests": [found(91, "!")],
    });
    const filters = "label_name[]=perf&label_name[]=ui&not[author_username]=bob&search=slow&sort=updated_desc&page=2";
    expect(yield* adapter.searches.all(APP, `${LIST}/issues?${filters}`)).toMatchObject([
      { id: "90", kind: "issue", repository: "acme/web/app", number: 5, author: { login: "ann" } },
    ]);
    const merges = "https://git.acme.dev/groups/acme/web/-/merge_requests/?state=merged&reviewer_username=ann";
    expect(yield* adapter.searches.all(APP, merges)).toMatchObject([{ id: "91", kind: "pull", number: 5 }]);
    expect(asked[0]?.query).toMatchObject({ state: "opened", search: "slow", order_by: "created_at", sort: "asc" });
    expect(asked[0]?.query).not.toMatchObject({ page: "2" });
    expect(Object.entries(asked[0]?.query ?? {}).filter(([name]) => name.startsWith("not["))).toEqual([
      ["not[author_username]", "bob"],
    ]);
    expect(asked[1]?.query).toMatchObject({ state: "merged", reviewer_username: "ann" });
  }),
);

it.live("refuses what is no list there, and a filter that it does not know, as more would be found", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({ "GET /issues": [] });
    const refusals = yield* Effect.forEach(
      ["label:bug", "https://gitlab.com/acme/app/-/issues", `${LIST}/pipelines`, `${LIST}/issues?weight=3`],
      (query) => Effect.flip(adapter.searches.all(APP, query)),
    );
    expect(refusals.map(({ reason }) => reason._tag)).toEqual(["Refused", "Refused", "Refused", "Refused"]);
    expect(refusals.at(-1)?.detail).toContain("`weight`");
    expect(asked).toEqual([]);
  }),
);

it.live("says which branch is the main one, and which are protected, also one that is not there yet", () =>
  Effect.gen(function* () {
    const known = {
      "GET ": { default_branch: "trunk" },
      "GET /repository/branches/trunk": { name: "trunk", protected: true },
      "GET /repository/branches/fix": { name: "fix", protected: false },
    };
    const { adapter } = adapterFor({
      ...known,
      "GET /protected_branches": [{ name: "trunk" }, { name: "v*-stable" }],
    });
    const branch = (name: string) => adapter.repos.branch(APP, name);
    expect(yield* branch("trunk")).toEqual({ isMain: true, isProtected: true });
    expect(yield* branch("fix")).toEqual({ isMain: false, isProtected: false });
    expect(yield* branch("v2-stable")).toEqual({ isMain: false, isProtected: true });
    expect(yield* branch("v2")).toEqual({ isMain: false, isProtected: false });
    const hidden = adapterFor({ ...known, "GET /protected_branches": reply(403, { message: "403 Forbidden" }) });
    expect(yield* hidden.adapter.repos.branch(APP, "v2")).toEqual({ isMain: false, isProtected: undefined });
  }),
);

const SECRET = "0123456789abcdef0123456789abcdef";

it.live("gets uploads and files of a project by its API, and uploads of an older server where they are", () =>
  Effect.gen(function* () {
    const image = reply(200, "bytes", { "content-type": "application/octet-stream" });
    const { adapter, asked } = adapterFor({
      [`GET /uploads/${SECRET}/a.png`]: image,
      [`GET /acme/web/app/uploads/${SECRET}/old.png`]: image,
      "GET /repository/files/docs%2Fmap.png/raw": (url: URL) =>
        url.searchParams.get("ref") === "feature/tides" ? image : reply(404),
    });
    const get = (address: string) => adapter.picture(APP, { address: `${APP.address}/${address}` });
    expect((yield* get(`acme/web/app/uploads/${SECRET}/a.png`)).status).toBe(200);
    expect((yield* get(`acme/web/app/uploads/${SECRET}/old.png`)).status).toBe(200);
    expect((yield* get("acme/web/app/-/raw/feature/tides/docs/map.png")).status).toBe(200);
    expect(asked[0]?.authorization).toBe("Bearer secret");
    expect(yield* Effect.flip(get("acme/web/app/-/raw/main/none.png"))).toMatchObject({ reason: { _tag: "Missing" } });
  }),
);

it("knows which pictures only GitLab itself shows", () => {
  const known = (src: string) => pictureOnHost(APP, FORGE, src);
  const upload = `${APP.address}/acme/web/app/uploads/${SECRET}/a.png`;
  // It writes them so into a text.
  expect(known(`/uploads/${SECRET}/a.png`)).toBe(upload);
  expect(known(upload)).toBe(upload);
  expect(known(`${APP.address}/-/project/7/uploads/${SECRET}/a.mp4`)).toBeDefined();
  expect(known(`${APP.address}/acme/web/app/-/raw/main/a.png?ref_type=heads`)).toBeDefined();
  for (const src of [
    "https://a.example/a.png",
    `${APP.address}/users/sign_out`,
    `https://a.example/uploads/${SECRET}/a.png`,
  ]) {
    expect(known(src)).toBeUndefined();
  }
});

it.live("uploads a picture to the project, by the address that its texts have, and reads it back", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET ": { visibility: "public" },
      "POST /uploads": reply(201, {
        id: 5,
        url: `/uploads/${SECRET}/map.png`,
        full_path: `/-/project/7/uploads/${SECRET}/map.png`,
      }),
      [`GET /uploads/${SECRET}/map.png`]: reply(200, "a map", { "content-type": "image/png" }),
    });
    expect(yield* adapter.uploads.terms(APP)).toEqual({ largest: undefined, isPublic: true });
    const picture = { name: "map.png", type: "image/png", bytes: new TextEncoder().encode("a map") } as const;
    const address = yield* adapter.uploads.put(APP, picture);
    expect(address).toBe(`/uploads/${SECRET}/map.png`);
    const sent = asked.at(-1);
    const file = sent?.form?.["file"];
    expect(file).toMatchObject({ name: "map.png", type: "image/png", size: 5 });
    expect(sent?.authorization).toBe("Bearer secret");
    const known = pictureOnHost(APP, FORGE, address);
    expect((yield* adapter.picture(APP, { address: known ?? "" })).status).toBe(200);
  }),
);

it.live("says that a picture is too large for a server that has a limit of its own", () =>
  Effect.gen(function* () {
    const { adapter } = adapterFor({ "POST /uploads": refusal(413) });
    const picture = { name: "map.png", type: "image/png", bytes: new Uint8Array(3000) } as const;
    expect(yield* Effect.flip(adapter.uploads.put(APP, picture))).toMatchObject({
      reason: { _tag: "Refused" },
      detail: expect.stringMatching(/map\.png.*2\.9 KB.*smaller/),
    });
  }),
);

const changedOn = (day: number, state: string) => ({ state, updated_at: `2026-01-0${day}T10:00:00Z` });

it.live("finds for a person with a request for each combination, and has each one once", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /api/v4/user": user("ann"),
      "GET /api/v4/merge_requests": (url: URL) =>
        url.searchParams.get("state") === "merged"
          ? [{ ...found(1, "!"), ...changedOn(1, "merged") }]
          : [
              { ...found(1, "!"), ...changedOn(1, "merged") },
              { ...found(2, "!"), iid: 6, ...changedOn(2, "closed"), draft: true },
            ],
    });
    const seen = yield* adapter.searches.find(APP, {
      kind: "pull",
      text: "gauge",
      state: "closed",
      repositories: [],
      by: { author: ["@me"], label: ["perf", "ui"], checks: ["failing"] },
    });
    const lists = asked.filter(({ route }) => route.includes("merge_requests")).map(({ query }) => query);
    expect(lists.map(({ state, labels, "labels[]": several }) => `${state} ${labels ?? several}`).toSorted()).toEqual([
      "closed perf",
      "closed ui",
      "merged perf",
      "merged ui",
    ]);
    expect(lists[0]).toMatchObject({ author_username: "ann", search: "gauge", scope: "all", order_by: "updated_at" });
    expect(seen).toMatchObject({ total: 2, unused: ["checks"] });
    expect(seen.items.map(({ number, state }) => [number, state])).toEqual([
      [6, "closed"],
      [5, "merged"],
    ]);
  }),
);

it.live("finds the merge request and the issue of a number, which GitLab counts apart", () =>
  Effect.gen(function* () {
    const { head_pipeline: _pipeline, ...issue } = merge;
    const { adapter, asked } = adapterFor({
      "GET /merge_requests/5": merge,
      "GET /issues/5": { ...issue, title: "Slow", state: "closed" },
      "GET /issues/6": { ...issue, iid: 6, title: "Slower" },
      "GET /issues": [],
    });
    expect(yield* adapter.code.numbered({ ...APP, number: 5 })).toMatchObject([
      { kind: "pull", title: "Draft: Faster", state: "draft" },
      { kind: "issue", title: "Slow", state: "closed" },
    ]);
    // Without the one, the other is still found.
    expect(yield* adapter.code.numbered({ ...APP, number: 6 })).toMatchObject([{ kind: "issue", title: "Slower" }]);

    const wanted = { kind: "issue", text: "slow", inTitle: true, repositories: [APP.repository], by: {} } as const;
    yield* adapter.searches.find(APP, wanted);
    expect(asked.at(-1)?.query).toMatchObject({ search: "slow", in: "title" });
  }),
);

it.live("asks GitLab nothing for a search of too many combinations", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({});
    const repositories = Array.from({ length: 13 }, (_, index) => `acme/app-${index}`);
    const problem = yield* Effect.flip(adapter.searches.find(APP, { kind: "issue", text: "x", repositories, by: {} }));
    expect(problem).toMatchObject({ reason: { _tag: "Refused" } });
    expect(asked).toEqual([]);
  }),
);

const AT = { ...APP, number: 5 };
const outcomeOf = <A>(run: Effect.Effect<A, ForgeProblem>) =>
  Effect.match(run, { onSuccess: () => "done" as const, onFailure: ({ reason }) => reason._tag });
const writesIn = (asked: ReturnType<typeof adapterFor>["asked"]) =>
  asked.filter(({ route }) => !route.startsWith("GET")).map(({ route, json }) => [route, json]);

it.live("rebases a merge request at the commit that was seen, and has it merged once it is ready", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /merge_requests/5": { ...merge, merge_when_pipeline_succeeds: true, detailed_merge_status: "need_rebase" },
      "GET /merge_requests/5/approvals": answers["GET /merge_requests/5/approvals"],
      "GET /pipelines/70/jobs": [],
      "GET /merge_requests/5/discussions": [],
      "PUT /merge_requests/5/rebase": reply(202, { rebase_in_progress: true }),
      "PUT /merge_requests/5/merge": merge,
      "POST /merge_requests/5/cancel_merge_when_pipeline_succeeds": reply(201, {}),
    });
    expect(yield* adapter.code.pull(AT)).toMatchObject({ isBehind: true, mergesBy: "merge", isFromFork: false });
    expect(yield* adapter.code.terms()).toEqual({ _tag: "CanWait" });
    expect(yield* outcomeOf(adapter.code.updateBranch(AT, { way: "rebase", commit: "old" }))).toBe("Changed");
    expect(writesIn(asked)).toEqual([]);
    yield* adapter.code.updateBranch(AT, { way: "rebase", commit: "abc" });
    yield* adapter.code.mergeLater(AT, { method: "squash", commit: "abc" });
    yield* adapter.code.mergeLater(AT, null);
    // The server is too old for its newer name.
    expect(writesIn(asked)).toMatchObject([
      ["PUT /merge_requests/5/rebase", {}],
      ["PUT /merge_requests/5/merge", { sha: "abc", squash: true, auto_merge: true }],
      ["POST /merge_requests/5/cancel_auto_merge", undefined],
      ["POST /merge_requests/5/cancel_merge_when_pipeline_succeeds", undefined],
    ]);
  }),
);

it.live("says why GitLab could not rebase, which it tells only after it has answered", () =>
  Effect.gen(function* () {
    let looks = 0;
    const { adapter } = adapterFor({
      "GET /merge_requests/5": () => {
        looks += 1;
        return { ...merge, rebase_in_progress: looks === 2, merge_error: looks > 2 ? "Rebase locally" : null };
      },
      "PUT /merge_requests/5/rebase": reply(202, { rebase_in_progress: true }),
    });
    expect(yield* Effect.flip(adapter.code.updateBranch(AT, { way: "rebase", commit: "abc" }))).toMatchObject({
      reason: { _tag: "Refused" },
      detail: "Rebase locally",
    });
  }),
);

it.live("deletes a branch at the commit that was merged, makes it again, and reverts on a branch of its own", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /repository/branches/faster": { name: "faster", commit: { id: "abc" } },
      "DELETE /repository/branches/faster": reply(204),
      "DELETE /repository/branches/revert-5ea5ea5": reply(204),
      "POST /repository/branches": reply(201, { name: "faster" }),
      "GET /merge_requests/5": { ...merge, title: "Faster", merge_commit_sha: "5ea5ea5ea5ea" },
      "POST /repository/commits/5ea5ea5ea5ea/revert": refusal(400),
    });
    expect(yield* adapter.code.headBranch(APP, "gone")).toEqual({ commit: null });
    expect(yield* outcomeOf(adapter.code.deleteBranch(APP, { name: "faster", commit: "old" }))).toBe("Changed");
    expect(writesIn(asked)).toEqual([]);
    yield* adapter.code.deleteBranch(APP, { name: "faster", commit: "abc" });
    yield* adapter.code.restoreBranch(APP, { name: "faster", commit: "abc" });
    asked.length = 0;
    expect(yield* outcomeOf(adapter.code.revert(AT))).not.toBe("done");
    // What was made for it does not stay.
    expect(writesIn(asked).map(([route]) => route)).toEqual([
      "POST /repository/branches",
      "POST /repository/commits/5ea5ea5ea5ea/revert",
      "DELETE /repository/branches/revert-5ea5ea5",
    ]);
  }),
);

it.live("edits and deletes a comment, but not one that is another by now", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      "GET /merge_requests/5/notes/1": note(1),
      "PUT /merge_requests/5/notes/1": note(1),
      "DELETE /issues/5/notes/2": reply(204),
    });
    const of = { ...AT, kind: "pull" as const, comment: "1" };
    expect(yield* outcomeOf(adapter.comments.edit(of, { body: "new", was: "older" }))).toBe("Changed");
    expect(writesIn(asked)).toEqual([]);
    yield* adapter.comments.edit(of, { body: "new", was: "said 1" });
    yield* adapter.comments.remove({ ...of, kind: "issue", comment: "2" });
    expect(writesIn(asked)).toEqual([
      ["PUT /merge_requests/5/notes/1", { body: "new" }],
      ["DELETE /issues/5/notes/2", undefined],
    ]);
  }),
);
