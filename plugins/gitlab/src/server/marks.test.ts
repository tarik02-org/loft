import { answering, reply } from "@loft/plugin-coding/testing/answering";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { makeMarks } from "./marks.ts";

const HOST = { address: "https://git.acme.dev", token: Redacted.make("secret"), username: null };
const APP = "acme/web/app";

const merge = {
  id: "gid://gitlab/MergeRequest/500",
  iid: "5",
  state: "opened",
  draft: false,
  updatedAt: "2026-01-02T10:00:00Z",
  diffHeadSha: "abc",
  detailedMergeStatus: "NOT_APPROVED",
  conflicts: false,
  approved: false,
  approvedBy: { nodes: [{ id: "gid://gitlab/User/1" }, { id: "gid://gitlab/User/2" }] },
  userNotesCount: 1,
  headPipeline: {
    id: "gid://gitlab/Ci::Pipeline/70",
    status: "RUNNING",
    updatedAt: "2026-01-02T10:00:00Z",
    jobs: { nodes: [{ id: "gid://gitlab/Ci::Build/1" }] },
    stages: {
      nodes: [
        { id: "gid://gitlab/Ci::Stage/1", status: "success" },
        { id: "gid://gitlab/Ci::Stage/2", status: "running" },
        { id: "gid://gitlab/Ci::Stage/3", status: "created" },
      ],
    },
  },
};
const projects = (all: Readonly<Record<string, ReadonlyArray<object>>>) => ({
  data: {
    projects: {
      nodes: Object.entries(all).map(([fullPath, nodes]) => ({
        id: `gid://gitlab/Project/${fullPath.length}`,
        fullPath,
        mergeRequests: { nodes },
      })),
    },
  },
});
/** GitLab, as far as it answers queries: with what is said now. */
const gitlab = (first: unknown) => {
  const now = { answer: first };
  const { asked, http } = answering({
    answers: { "POST git.acme.dev/api/graphql": () => now.answer },
    missing: { message: "404 Not found" },
  });
  const learned: Array<unknown> = [];
  const { marks, checks } = makeMarks(http, (address, item, place) =>
    Effect.sync(() => {
      learned.push([address, item, place]);
    }),
  );
  return { now, asked, learned, checks, of: (...items: Parameters<typeof marks>[1]) => marks(HOST, items) };
};
const five = { repository: APP, number: 5 };

it.effect("keeps pipeline results distinct from absent merge requests and absent pipelines", () =>
  Effect.gen(function* () {
    const { checks } = gitlab(
      projects({
        [APP]: [
          merge,
          { ...merge, iid: "6", headPipeline: { ...merge.headPipeline, status: "SUCCESS" } },
          { ...merge, iid: "7", headPipeline: { ...merge.headPipeline, status: "FAILED" } },
          { ...merge, iid: "8", headPipeline: null },
        ],
      }),
    );
    expect(
      yield* checks(
        HOST,
        [5, 6, 7, 8, 9].map((number) => ({ repository: APP, number })),
      ),
    ).toEqual(["pending", "passing", "failing", null, undefined]);
  }),
);

it.effect("tells of merge requests in several projects by one query, and nothing of those that it does not find", () =>
  Effect.gen(function* () {
    const { asked, of } = gitlab(
      // Both have both numbers, as GitLab is asked for each of them in each of the projects.
      projects({ [APP]: [merge, { ...merge, iid: "6" }], "acme/api": [{ ...merge, iid: "6", diffHeadSha: "def" }] }),
    );
    const [app, api, none, gone] = yield* of(
      { repository: "Acme/Web/App", number: 5 },
      { repository: "acme/api", number: 6 },
      { repository: "acme/api", number: 5 },
      { repository: "acme/gone", number: 6 },
    );
    expect(asked).toMatchObject([
      {
        authorization: "Bearer secret",
        json: { variables: { projects: ["Acme/Web/App", "acme/api", "acme/gone"], numbers: ["5", "6"] } },
      },
    ]);
    expect(app).toContain("abc");
    expect(api).toContain("def");
    expect([none, gone]).toEqual([null, null]);
  }),
);

it.effect("learns what its live events are asked with, and only of stages that go on, without a mark of its own", () =>
  Effect.gen(function* () {
    const { now, learned, of } = gitlab(projects({ [APP]: [merge] }));
    const before = yield* of(five);
    const headPipeline = { ...merge.headPipeline, stages: { nodes: [] } };
    now.answer = projects({ [APP]: [{ ...merge, headPipeline }] });
    expect(yield* of(five)).toEqual(before);
    const place = { project: `gid://gitlab/Project/${APP.length}`, merge: merge.id };
    expect(learned).toEqual([
      [HOST.address, five, { ...place, stages: ["gid://gitlab/Ci::Stage/2", "gid://gitlab/Ci::Stage/3"] }],
      [HOST.address, five, { ...place, stages: [] }],
    ]);
  }),
);

it.effect("says the same until something happens that a thread would hear of", () =>
  Effect.gen(function* () {
    const { now, of } = gitlab(projects({ [APP]: [merge] }));
    const markOf = (more: object) => {
      now.answer = projects({ [APP]: [{ ...merge, ...more }] });
      return Effect.map(of(five), ([mark]) => mark);
    };
    const pipeline = (more: object) => ({ headPipeline: { ...merge.headPipeline, ...more } });
    const before = yield* markOf({});
    // GitLab promises no order of these.
    const inOtherOrder = yield* markOf({ approvedBy: { nodes: merge.approvedBy.nodes.toReversed() } });
    const after = yield* Effect.forEach(
      [
        { state: "merged" },
        { draft: true },
        { updatedAt: "2026-01-02T10:00:01Z" },
        { diffHeadSha: "def" },
        { conflicts: true },
        { detailedMergeStatus: "MERGEABLE" },
        { approved: true },
        { approvedBy: { nodes: [] } },
        { userNotesCount: 2 },
        { headPipeline: null },
        pipeline({ id: "gid://gitlab/Ci::Pipeline/71" }),
        pipeline({ status: "SUCCESS" }),
        // It fails while the others still run, or ran again and failed again.
        pipeline({ jobs: { nodes: [] } }),
        pipeline({ jobs: { nodes: [{ id: "gid://gitlab/Ci::Build/2" }] } }),
      ],
      markOf,
    );
    expect(before).toEqual(expect.any(String));
    expect(inOtherOrder).toBe(before);
    expect(new Set([before, ...after]).size).toBe(after.length + 1);
    expect(after).not.toContain(null);
  }),
);

it.effect("says nothing of one while GitLab does not know whether it can be merged, as only reading it finds out", () =>
  Effect.gen(function* () {
    const { now, of } = gitlab(undefined);
    const marks = yield* Effect.forEach(["UNCHECKED", "CHECKING", "PREPARING", null, "MERGEABLE"], (status) => {
      now.answer = projects({ [APP]: [{ ...merge, detailedMergeStatus: status }] });
      return Effect.map(of(five), ([mark]) => mark);
    });
    expect(marks).toEqual([null, null, null, null, expect.any(String)]);
  }),
);

it.effect("leaves a server alone for an hour that does not know the query", () =>
  Effect.gen(function* () {
    const older = {
      errors: [
        {
          message: "Field 'projects' doesn't accept argument 'fullPaths'",
          extensions: { code: "argumentNotAccepted" },
        },
      ],
    };
    for (const answer of [older, reply(404, { error: "404 Not Found" }), reply(403, { message: "Forbidden" })]) {
      const { now, asked, of } = gitlab(answer);
      const first = yield* of(five);
      now.answer = projects({ [APP]: [merge] });
      yield* TestClock.adjust("59 minutes");
      const meanwhile = yield* of(five);
      const times = asked.length;
      yield* TestClock.adjust("2 minutes");
      const afterwards = yield* of(five);
      expect([first, meanwhile, times]).toEqual([[null], [null], 1]);
      expect(afterwards).toEqual([expect.any(String)]);
    }
  }),
);

it.effect("says that it was asked too much, or gave no answer, and is asked again the next time", () =>
  Effect.gen(function* () {
    const { now, of } = gitlab(reply(429, "Retry later", { "retry-after": "60" }));
    const busy = yield* Effect.flip(of(five));
    now.answer = reply(502, "Bad gateway");
    const away = yield* Effect.flip(of(five));
    now.answer = projects({ [APP]: [merge] });
    expect(busy).toMatchObject({ reason: { _tag: "Busy" }, wait: 60_000 });
    expect(away).toMatchObject({ reason: { _tag: "Unavailable" } });
    expect(yield* of(five)).toEqual([expect.any(String)]);
  }),
);
