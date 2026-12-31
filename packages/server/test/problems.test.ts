// @module-tag database
import { problemsPlugin } from "@loft/plugin-problems/server/plugin";
import { ProblemRpcs } from "@loft/plugin-problems/ProblemRpcs";
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { forFile } from "./support/forFile.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { askPlugin } from "./support/loft/openPage.ts";
import { call } from "./support/plain.ts";

const PROBLEM = {
  title: "No more memory",
  wanted: "Run the linter",
  happened: "It has 4 GB, and nobody can change that",
  severity: "blocked",
  tool: "report_problem",
};

// With a whole Loft: what is known of a call and its thread, the notification, and that an answer wakes the agent are of
// parts that only it puts together. What the plugin makes of a report is in `plugins/problems/test`.

const machine = await forFile(makeMachine);
const server = await forFile(machine.start({}, { plugins: [problemsPlugin] }));
const headers = await forFile(
  Effect.map(
    server.request("POST /api/auth/setup", { body: { secret: server.setupSecret() ?? "", password: PASSWORD } }),
    (answered) => ({ cookie: cookieOf(answered) }),
  ),
);
const loft = await forFile(server.loft(headers));
const problems = await forFile(askPlugin(server.host, headers, "problems", ProblemRpcs));

it.live("notifies the person of a thread that is blocked, and has it go on with their answer", () =>
  Effect.gen(function* () {
    const { id: threadId } = yield* loft["threads.start"]({
      place: { parentId: null, environmentIds: [] },
      model: ModelId.make("demo/echo"),
      effort: null,
      message: { text: call("report_problem", PROBLEM), attachmentIds: [] },
    });
    const [line] = yield* problems.list().pipe(waitUntil("the problem", (all) => all.length === 1));
    const { id: problemId } = yield* Effect.fromNullishOr(line);
    expect(yield* problems.get({ problemId })).toMatchObject({
      title: "No more memory",
      waiting: 1,
      reports: [{ threadId, model: "demo/echo", tool: "report_problem", plugin: { name: "Problems" }, loft: "dev" }],
    });
    const told = loft["notifications.told"]();
    const [first] = yield* told.pipe(waitUntil("a notification", (all) => all.length > 0));
    expect(first).toMatchObject({ threadId, kind: "asks", body: "Reported a problem that blocks it" });

    expect(yield* problems.answer({ problemId, state: "done", answer: "It has 8 GB now" })).toBe(1);
    yield* told.pipe(waitUntil("the notification to be taken back", (all) => all.every(({ kind }) => kind !== "asks")));
    const said = machine.sql((sql) =>
      sql`
        SELECT 1 FROM turns o JOIN branches b ON b.id = o.branch_id WHERE b.thread_id = ${threadId} AND o.ended_at IS NOT NULL
      `.pipe(waitUntil("the turn that the answer woke", (ended) => ended.length > 1)),
    );
    yield* said;
  }),
);
