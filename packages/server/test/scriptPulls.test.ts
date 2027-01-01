// @module-tag database
import { waitForSome } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import { aPull, fakeForgePlugin, merged, pulls, resetForge } from "@loft/plugin-coding/testing/fakeForge";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { afterEach, expect, layer } from "@effect/vitest";

import { hastened } from "./support/hastened.ts";
import { codingApp, untilSome, working } from "./support/kits/forgeKit.ts";
import { say, settled } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { ofTool } from "./support/policies.ts";
import { itemsOf } from "./support/threads.ts";

const options = { clock: hastened("10 seconds"), plugins: [codingPlugin, fakeForgePlugin, codingApp.plugin] };
afterEach(resetForge);

const check = (state: "pending" | "success" | "failure") => {
  pulls.set(
    12,
    aPull(12, { checks: [{ id: "1", name: "test", state, description: null, url: null, took: null, hasLog: true }] }),
  );
};

const script = call("codemode", {
  background: true,
  code: `
  const pull = "acme/app#12";
  say("Waiting for CI");
  const { checked, state, commit } = await tools.wait_for_pull({ pull });
  if (state !== "open" || checked !== "passing") throw Error("CI: " + checked);
  const result = await tools.pulls__merge({ pull, commit });
  if (result !== "Merged") return result;
  say("**Merged #12** ✅");
  done({ wake: false });
`,
});

const turns = (id: ThreadId) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) =>
      sql`SELECT t.first_position FROM turns t JOIN branches b ON b.id = t.branch_id WHERE b.thread_id = ${id} ORDER BY t.first_position`,
  );

// A script resumes the same turn. Even a quiet script leaves an Outcome, but only a wake gets an answer.
const answered = Effect.fnUntraced(function* (id: ThreadId) {
  const outcome = yield* itemsOf(id).pipe(
    Effect.map((items) => items.find(({ content }) => content._tag === "Outcome")),
    waitForSome("the result of the script"),
  );
  const after = yield* settled(id, outcome.position);
  expect(after.at(-1)?.content).toMatchObject({ _tag: "Assistant", error: null });
  return outcome.content;
});

const start = Effect.fnUntraced(function* (merge: "allow" | "never" = "allow") {
  check("pending");
  const { id } = yield* working({ lines: [ofTool("pulls/wait_for_pull", "allow"), ofTool("pulls/merge", merge)] });
  expect(resultOf(yield* say(id, script))).toMatchObject({ left: "goesOn" });
  const sql = yield* SqlClient.SqlClient;
  yield* untilSome(
    "the pending pull",
    sql`SELECT 1 FROM plugin_coding.links WHERE thread_id = ${id} AND glance->>'checked' = 'pending'`,
  );
  return id;
});

const finish = Effect.fnUntraced(function* (id: ThreadId, state: "failure" | "success") {
  const { links } = yield* codingApp.services;
  const link = yield* Effect.fromNullishOr((yield* links.ofThread(id))[0]);
  expect(link.isWatched).toBe(false);
  check(state);
  yield* links.look(link.ref);
  if (state === "success") {
    yield* links.look(link.ref);
  }
});

const ended = Effect.fnUntraced(function* (id: ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  return yield* untilSome(
    "stored completion",
    sql`SELECT outcome::jsonb->>'state' AS state FROM left_calls WHERE thread_id = ${id} AND outcome IS NOT NULL`,
  );
});

// Only a server runs the plugin through permissions, replays a left call and decides whether to wake its agent.
layer(LoftThatStops(options), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("resumes after restart and merges once without another turn or a pending wake", () =>
    Effect.gen(function* () {
      const id = yield* onServer(start());
      const before = yield* onServer(turns(id));
      yield* restart(options);
      yield* onServer(
        Effect.gen(function* () {
          yield* finish(id, "success");
          expect(yield* ended(id)).toEqual([{ state: "done" }]);
          expect(merged).toEqual([{ number: 12, method: "squash" }]);
          const items = yield* itemsOf(id);
          expect(
            items.flatMap(({ content }) =>
              content._tag === "Assistant" && (content.text === "Waiting for CI" || content.text.includes("Merged #12"))
                ? [content.text]
                : [],
            ),
          ).toEqual(["Waiting for CI", "**Merged #12** ✅"]);
          const sql = yield* SqlClient.SqlClient;
          expect(yield* turns(id)).toEqual(before);
          expect(items.some(({ content }) => content._tag === "Wake")).toBe(false);
          expect(items.find(({ content }) => content._tag === "Outcome")?.content).toMatchObject({
            state: "done",
            calls: [
              { name: "wait_for_pull", state: "done" },
              { name: "pulls__merge", state: "done" },
            ],
          });
          expect(yield* sql`SELECT 1 FROM thread_inbox WHERE thread_id = ${id} AND delivered_at IS NULL`).toEqual([]);
        }),
      );
    }),
  );

  it.effect("wakes with the failure instead of merging on red", () =>
    onServer(
      Effect.gen(function* () {
        const id = yield* start();
        yield* finish(id, "failure");
        expect(yield* answered(id)).toMatchObject({ state: "failed", text: expect.stringContaining("CI: failing") });
        expect(merged).toEqual([]);
      }),
    ),
  );

  it.effect("still enforces the merge policy after green and wakes on refusal", () =>
    onServer(
      Effect.gen(function* () {
        const id = yield* start("never");
        yield* finish(id, "success");
        expect(yield* answered(id)).toMatchObject({ state: "failed", text: expect.stringContaining("pulls__merge") });
        expect(merged).toEqual([]);
      }),
    ),
  );

  it.effect("ends the wait if removing the account deletes its link", () =>
    onServer(
      Effect.gen(function* () {
        const id = yield* start();
        const { accounts, links } = yield* codingApp.services;
        const link = yield* Effect.fromNullishOr((yield* links.ofThread(id))[0]);
        yield* accounts.remove(link.ref.accountId);
        expect(yield* answered(id)).toMatchObject({
          state: "failed",
          text: expect.stringMatching(/wait_for_pull: .*(removed|no longer available)/),
        });
        expect(merged).toEqual([]);
      }),
    ),
  );

  it.effect("wakes on a wait timeout", () =>
    onServer(
      Effect.gen(function* () {
        check("pending");
        const { id } = yield* working();
        yield* say(
          id,
          call("codemode", {
            background: true,
            code: 'await tools.wait_for_pull({ pull: "acme/app#12" }, { timeout: 100 }); done({ wake: false });',
          }),
        );
        expect(yield* answered(id)).toMatchObject({
          state: "failed",
          text: expect.stringContaining("Its time was over"),
        });
      }),
    ),
  );

  it.effect("stops the wait with left_call before green", () =>
    onServer(
      Effect.gen(function* () {
        const id = yield* start();
        const result = resultOf(yield* say(id, call("left_call", { call: "call-1", do: "stop" })));
        expect(result?.text).toContain("is stopped");
        yield* finish(id, "success");
        expect(yield* ended(id)).toEqual([{ state: "stopped" }]);
        expect(merged).toEqual([]);
      }),
    ),
  );
});
