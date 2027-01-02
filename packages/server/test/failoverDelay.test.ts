// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { ProviderHealth } from "../src/providers/ProviderHealth.ts";
import { Threads } from "../src/threads/Threads.ts";
import { profile, provide } from "./support/kits/modelKit.ts";
import { LoftThatStops, onServer, restart, startAnother } from "./support/loft/loftTest.ts";
import { configure } from "./support/saidSettings.ts";

const rested = (id: ThreadId) =>
  Effect.flatMap(Threads, ({ get }) => get(id)).pipe(waitUntil("the thread at rest", (one) => one.state !== "running"));

const countdown = Effect.fnUntraced(function* (delaySeconds = 60, blocked = false, inPool = false) {
  const first = yield* provide({ opus: {} });
  const second = yield* provide({ opus: {} });
  const backup = yield* profile({ model: second.model("opus") });
  const pool = yield* profile({ model: first.model("opus"), targets: [second.model("opus")] });
  first.apis.callsNothing = true;
  second.apis.callsNothing = true;
  const threads = yield* Threads;
  const { id, projectId } = yield* threads.start("user", {
    place: { parentId: null, environmentIds: [] },
    model: inPool ? { profile: pool.id } : first.model("opus"),
    title: "At the pier",
    effort: null,
    message: { text: "how high?", attachmentIds: [] },
  });
  yield* configure(projectId, { settings: { failover: { profiles: [backup.id], waitMinutes: 0, delaySeconds } } });
  if (blocked) {
    const reservation = yield* (yield* ProviderHealth).reserve(first.model("opus"), id);
    if (reservation._tag === "Reserved") {
      yield* reservation.failed("rate_limit", { retryAfter: 5000 });
    }
  } else {
    first.apis.failing.push({ status: 401, body: '{"error":{"message":"Unauthorized"}}' });
  }
  yield* (yield* AgentRunner).wake(id);
  const shown = yield* threads
    .get(id)
    .pipe(waitUntil("a choice or an answer", (one) => one.pendingFailover !== undefined || one.state !== "running"));
  expect(shown.pendingFailover).toMatchObject({
    name: inPool ? second.model("opus") : backup.name,
    phase: "countdown",
    blocked,
  });
  const pending = yield* Effect.fromNullishOr(shown.pendingFailover);
  expect(second.apis.asked).toHaveLength(0);
  return { id, first, second, backup, pending, pool };
});

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect.each(["switch", "wait", "stop"] as const)("offers the profile target before the place: %s", (decision) =>
    onServer(
      Effect.gen(function* () {
        const { id, first, second, pending, pool } = yield* countdown(60, false, true);
        const threads = yield* Threads;
        expect(pending.profileId).toBe(pool.id);
        yield* threads.decideFailover(id, pending.id, decision);
        if (decision === "wait") {
          yield* threads.resetHealth({ provider: first.name, model: null });
        }
        expect(yield* rested(id)).toMatchObject({ model: decision === "switch" ? pending.target : pending.model });
        expect(second.apis.asked).toHaveLength(decision === "switch" ? 1 : 0);
        expect(first.apis.asked).toHaveLength(decision === "wait" ? 2 : 1);
      }),
    ),
  );

  it.effect("keeps the original deadline across a restart and switches once on request", () =>
    Effect.gen(function* () {
      const { id, pending, second, backup } = yield* onServer(countdown());
      expect(pending).toMatchObject({ reason: "auth", until: null });
      yield* restart();
      yield* onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          expect((yield* threads.get(id)).pendingFailover).toEqual(pending);
          yield* threads.decideFailover(id, pending.id, "switch");
          const done = yield* rested(id);
          expect(done).toMatchObject({ state: "idle", profile: { id: backup.id } });
          expect(done.pendingFailover).toBeUndefined();
          expect(second.apis.asked).toHaveLength(1);
          expect(yield* Effect.flip(threads.decideFailover(id, pending.id, "stop"))).toMatchObject({
            _tag: "Rejected",
          });
        }),
      );
    }),
  );

  it.effect("switches at the deadline without a person", () =>
    onServer(
      Effect.gen(function* () {
        const { id, backup, pending } = yield* countdown(1);
        expect(yield* rested(id)).toMatchObject({ state: "idle", profile: { id: backup.id } });
        expect(Date.now()).toBeGreaterThanOrEqual(pending.deadline);
      }),
    ),
  );

  it.effect("keeps waiting through a restart, then retries the original after a reset on another server", () =>
    Effect.gen(function* () {
      const { id, pending, first, second } = yield* onServer(countdown());
      yield* onServer(Effect.flatMap(Threads, (threads) => threads.decideFailover(id, pending.id, "wait")));
      yield* restart();
      const other = yield* startAnother();
      yield* onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          expect((yield* threads.get(id)).pendingFailover?.phase).toBe("waiting");
          const health = yield* ProviderHealth;
          yield* health.list.pipe(
            waitUntil("the original key to reset", (issues) => issues.some((one) => one.provider === first.name)),
          );
          yield* other.run(Effect.flatMap(Threads, (peer) => peer.resetHealth({ provider: first.name, model: null })));
          const done = yield* threads
            .get(id)
            .pipe(
              waitUntil(
                "the answer or a second countdown",
                (one) => one.state !== "running" || one.pendingFailover?.phase === "countdown",
              ),
            );
          expect(done).toMatchObject({ state: "idle", model: pending.model });
          expect(first.apis.asked).toHaveLength(2);
          expect(second.apis.asked).toHaveLength(0);
        }),
      );
    }),
  );

  it.effect("delivers the untouched message once after the cooldown, even if woken twice", () =>
    onServer(
      Effect.gen(function* () {
        const { id, pending, first, second } = yield* countdown(60, true);
        expect(first.apis.asked).toHaveLength(0);
        yield* (yield* AgentRunner).wake(id);
        yield* (yield* Threads).decideFailover(id, pending.id, "wait");
        expect(yield* rested(id)).toMatchObject({ state: "idle", model: pending.model });
        expect(first.apis.asked).toHaveLength(1);
        expect(first.apis.asked[0]?.text).toContain("how high?");
        expect(second.apis.asked).toHaveLength(0);
      }),
    ),
  );

  it.effect("goes on with another model as soon as the person chooses one in place of the wait", () =>
    onServer(
      Effect.gen(function* () {
        const { id, pending, second } = yield* countdown();
        const threads = yield* Threads;
        yield* threads.decideFailover(id, pending.id, "wait");
        yield* threads.update(id, { model: second.model("opus") }, "person");
        const done = yield* rested(id);
        expect(done.pendingFailover).toBeUndefined();
        expect(done).toMatchObject({ state: "idle", result: "done", model: second.model("opus") });
        expect(second.apis.asked).toHaveLength(1);
      }),
    ),
  );

  it.effect.each(["card", "thread"])("stops without a switch from the %s", (source) =>
    onServer(
      Effect.gen(function* () {
        const { id, pending, second } = yield* countdown();
        if (source === "card") {
          yield* (yield* Threads).decideFailover(id, pending.id, "stop");
        }
        yield* (yield* AgentRunner).stop(id);
        const stopped = yield* rested(id);
        expect(stopped.pendingFailover).toBeUndefined();
        expect(stopped.model).toBe(pending.model);
        expect(stopped.result).toBe("stopped");
        expect(second.apis.asked).toHaveLength(0);
      }),
    ),
  );
});
