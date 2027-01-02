// @module-tag database
import { now } from "@loft/database/time";
import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import type { Chosen } from "@loft/domain/Profile";
import type { Protocol } from "@loft/domain/Provider";
import { waitUntil } from "@loft/domain/testing/waiting";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { History } from "../src/history/History.ts";
import { Profiles } from "../src/profiles/Profiles.ts";
import { ProviderHealth } from "../src/providers/ProviderHealth.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Resumes } from "../src/threads/Resumes.ts";
import { Threads } from "../src/threads/Threads.ts";
import { settled, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, runOutside, stopServer } from "./support/loft/loftTest.ts";
import { texts } from "./support/plain.ts";
import { profile, provide } from "./support/kits/modelKit.ts";
import { itemsOf, lastPosition } from "./support/threads.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const PROTOCOL: Protocol = "openai-completions";

/** Far enough away that the server, whose clock is the real one, has nothing to do with it in a test. */
const refusal = (resetsAt: number) => ({
  status: 429,
  body: JSON.stringify({ error: { message: "No more for now", resets_at: resetsAt / 1000 } }),
});

const untilItWaits = (id: Thread.ThreadId) =>
  Effect.flatMap(Threads, ({ get }) => get(id)).pipe(
    waitUntil("the wait for the limit", ({ pendingFailover }) => pendingFailover?.phase === "waiting"),
  );

/** One that has met the limit as often as it waits for that, and so ends at it. */
const endingAt = Effect.fnUntraced(function* (chosen: Chosen, model: ModelId) {
  const threads = yield* Threads;
  const sql = yield* SqlClient.SqlClient;
  const created = yield* threads.start("user", {
    place: { parentId: null, environmentIds: [] },
    model: chosen,
    effort: null,
    title: "made here",
    message: { text: "hello", attachmentIds: [] },
  });
  yield* (yield* AgentRunner).wake(created.id);
  yield* untilItWaits(created.id);
  yield* sql`
    UPDATE threads SET pending_failover = jsonb_set(pending_failover, '{waits}', '10') WHERE id = ${created.id}::uuid
  `;
  yield* threads.resetHealth({ provider: partsOf(model).provider, model });
  const items = yield* settled(created.id, 2);
  return { ...created, items };
});

/** A thread whose run ended at a limit, and that nobody has to look at any more. */
const limited = Effect.gen(function* () {
  const resetsAt = Math.ceil(Date.now() / 1000) * 1000 + 3 * HOUR;
  const { apis, model } = yield* provide({ one: { protocol: PROTOCOL }, other: { protocol: PROTOCOL } });
  const saved = yield* profile({ model: model("one"), options: { retries: 0 } });
  apis.failing.push(refusal(resetsAt), refusal(resetsAt));
  const { id, projectId, items } = yield* endingAt({ profile: saved.id }, model("one"));
  yield* (yield* Threads).update(id, { unread: false });
  return { id, projectId, resetsAt, apis, model, profile: saved, position: items.at(-1)?.position ?? 0 };
});

/** What the server does when it is that late. */
const dueAt = Effect.fnUntraced(function* (at: number) {
  const { due } = yield* Resumes;
  return yield* TestClock.setTime(at).pipe(Effect.andThen(due), Effect.provide(TestClock.layer()));
});
const resumesAt = (id: Thread.ThreadId) =>
  Effect.flatMap(Threads, ({ get }) => Effect.map(get(id), (found) => found.resumesAt));

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("can resume a second thread held by the same rate limit", () =>
    onServer(
      Effect.gen(function* () {
        const { id: first, apis, profile: saved, resetsAt } = yield* limited;
        apis.failing.push(refusal(resetsAt));
        const { id } = yield* endingAt({ profile: saved.id }, saved.model);
        const resumes = yield* Resumes;
        yield* resumes.set(id);
        yield* resumes.set(first);
        const { ids } = yield* dueAt(resetsAt + 5 * MINUTE);
        const health = yield* ProviderHealth;
        yield* health.reset(yield* Effect.fromNullishOr(yield* health.blocked(saved.model)));
        // Move only the breaker deadline into the past; the runner uses the real clock.
        const cold = yield* health.reserve(saved.model, first);
        if (cold._tag === "Reserved") {
          yield* cold.failed("rate_limit", { resetsAt: MINUTE }).pipe(Effect.provide(TestClock.layer()));
        }
        const [runner, threads] = [yield* AgentRunner, yield* Threads];
        expect(ids).toHaveLength(2);
        yield* Effect.forEach(ids, (one) => runner.wake(one));
        for (const one of ids) {
          yield* settled(one, 0);
          expect((yield* threads.get(one)).state).toBe("idle");
        }
      }),
    ),
  );

  it.effect("goes on once, a little after the reset, and waits by itself when that meets a limit too", () =>
    onServer(
      Effect.gen(function* () {
        const resumes = yield* Resumes;
        const { id, resetsAt, apis, position, profile: saved } = yield* limited;
        const unasked = yield* dueAt(resetsAt + HOUR);
        yield* resumes.set(id);
        const at = (yield* resumesAt(id)) ?? 0;
        const onTheSecond = yield* dueAt(resetsAt);
        // As two servers do.
        const due = yield* Effect.all([dueAt(at), dueAt(at)], { concurrency: 2 });
        // The server's own clock, unlike the scheduler's, is still before the reset.
        const health = yield* ProviderHealth;
        const issue = yield* Effect.fromNullishOr(yield* health.blocked(saved.model));
        yield* health.reset(issue);
        apis.failing.push(refusal(resetsAt + 5 * HOUR));
        yield* (yield* AgentRunner).wake(id);
        const { pendingFailover } = yield* untilItWaits(id);
        const items = yield* itemsOf(id, position);
        const after = { until: pendingFailover?.until, at: yield* resumesAt(id) };
        const seen = {
          id,
          resetsAt,
          at,
          unasked,
          onTheSecond,
          due,
          items,
          after,
          again: yield* dueAt(resetsAt + 6 * HOUR),
          told: apis.asked.at(-1)?.text,
        };
        expect(seen.unasked).toEqual({ ids: [], next: null });
        expect(seen.at).toBeGreaterThan(seen.resetsAt);
        expect(seen.at).toBeLessThanOrEqual(seen.resetsAt + 5 * MINUTE);
        expect(seen.onTheSecond).toEqual({ ids: [], next: seen.at });
        expect(seen.due.flatMap(({ ids }) => ids)).toEqual([seen.id]);
        // The same words as when a person has it go on.
        expect(seen.items[0]?.content).toMatchObject({ _tag: "Restart", after: "failed" });
        expect(seen.told).toContain("An error cut off what you were doing");
        expect(seen.items.at(-1)?.content).toMatchObject({ limit: { resetsAt: seen.resetsAt + 5 * HOUR } });
        expect(seen.after).toEqual({ until: seen.resetsAt + 5 * HOUR + MINUTE, at: undefined });
        expect(seen.again.ids).toEqual([]);
      }),
    ),
  );

  it.effect("knows of the limit however much was noted since", () =>
    onServer(
      Effect.gen(function* () {
        const history = yield* History;
        const { id } = yield* limited;
        for (let count = 0; count < 25; count += 1) {
          yield* history.note(id, { _tag: "Environment", name: "nimbus", attached: count % 2 === 0 });
        }
        const resumes = yield* Resumes;
        yield* resumes.set(id);
        const at = yield* resumesAt(id);
        // Other tests look at all that is due.
        yield* resumes.cancel(id);
        expect(at).not.toBeNull();
      }),
    ),
  );

  it.effect("does not go on by itself once the person did something else about it", () =>
    onServer(
      Effect.gen(function* () {
        const threads = yield* Threads;
        const resumes = yield* Resumes;
        const projects = yield* Projects;
        const profiles = yield* Profiles;
        type Limited = Effect.Success<typeof limited>;
        const ways: Readonly<Record<string, (it: Limited) => Effect.Effect<unknown, unknown>>> = {
          "chose another model": ({ id, model }) => threads.update(id, { model: model("other") }),
          "chose another model for its profile": ({ model, profile: one }) =>
            profiles.update(one.id, { ...one, model: model("other") }),
          "settled the project": ({ projectId }) => projects.update(projectId, { settled: true }),
        };
        const seen: Record<string, boolean> = {};
        for (const [name, way] of Object.entries(ways)) {
          const one = yield* limited;
          yield* resumes.set(one.id);
          yield* way(one);
          seen[name] = (yield* resumesAt(one.id)) !== undefined;
          // Other tests look at all that is due.
          yield* resumes.cancel(one.id);
        }
        expect(seen).toEqual({
          "chose another model": false,
          "chose another model for its profile": false,
          "settled the project": false,
        });
      }),
    ),
  );

  it.effect("is kept while the server is off, which goes on with it as it starts", () =>
    Effect.gen(function* () {
      const { id, position } = yield* onServer(
        Effect.gen(function* () {
          const { id: made } = yield* thread();
          return { id: made, position: yield* lastPosition(made) };
        }),
      );
      yield* stopServer;
      yield* runOutside(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`
        UPDATE threads SET state = 'failed', resume_at = ${yield* now} - interval '5 minutes' WHERE id::text = ${id}
      `;
        }),
      );
      yield* restart();
      const items = yield* onServer(settled(id, position));
      expect(items.map(({ content }) => content._tag)).toEqual(["Restart", "Assistant"]);
      expect(texts(items).at(-1)).toContain("Go on with what you were doing");
    }),
  );
});
