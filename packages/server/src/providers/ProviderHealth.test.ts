import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { modelIdOf } from "@loft/domain/Model";
import type { PendingFailover } from "@loft/domain/Thread";
import { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { DataDirectory } from "../site/DataDirectory.ts";
import { ProviderHealth } from "./ProviderHealth.ts";
import { ProviderHealthLive, ProviderHealthMemory } from "./ProviderHealthLive.ts";

const THREAD = ThreadId.make("one");
const ANOTHER = ThreadId.make("two");
const MODEL = modelIdOf("north", "a/b");
const OTHER = modelIdOf("north", "other");

const take = Effect.fnUntraced(function* (model = MODEL) {
  const health = yield* ProviderHealth;
  const attempt = yield* health.reserve(model, THREAD);
  if (attempt._tag === "Blocked") {
    return yield* Effect.die("Expected a reservation");
  }
  return attempt;
});

it.effect("lets only one thread probe after the provider's deadline and forgets the failure on success", () =>
  Effect.gen(function* () {
    const health = yield* ProviderHealth;
    yield* TestClock.setTime(1_000);
    const first = yield* take();
    const issue = yield* first.failed("rate_limit", { retryAfter: 500 });
    expect(issue).toEqual({
      provider: "north",
      model: MODEL,
      state: "cooling",
      reason: "rate_limit",
      until: 1_500,
      failures: 1,
    });
    expect(yield* health.reserve(MODEL, THREAD)).toEqual({ _tag: "Blocked", issue });
    expect(yield* health.blocked(OTHER)).toBeUndefined();

    yield* TestClock.setTime(1_500);
    expect(yield* health.list).toEqual([{ ...issue, state: "half_open" }]);
    expect(yield* health.blocked(MODEL)).toBeUndefined();
    const attempts = yield* Effect.all([health.reserve(MODEL, THREAD), health.reserve(MODEL, ANOTHER)], {
      concurrency: 2,
    });
    expect(yield* health.blocked(MODEL)).toMatchObject({ state: "half_open" });
    const probes = attempts.filter((a) => a._tag === "Reserved");
    expect(probes).toHaveLength(1);
    for (const probe of probes) {
      yield* probe.healthy;
    }
    expect(yield* health.list).toEqual([]);
    const next = yield* take();
    expect((yield* next.failed("overloaded"))?.failures).toBe(1);
  }).pipe(Effect.provide(ProviderHealthMemory)),
);

it.effect("releases an interrupted probe without treating it as recovery", () =>
  Effect.gen(function* () {
    const health = yield* ProviderHealth;
    const first = yield* take();
    yield* first.failed("quota", { resetsAt: 12_345 });
    expect(yield* health.blocked(MODEL)).toMatchObject({ until: 12_345 });
    yield* TestClock.setTime(12_345);
    const taken = yield* Deferred.make<void>();
    const fiber = yield* Effect.forkChild(
      Effect.gen(function* () {
        yield* take();
        yield* Deferred.succeed(taken, undefined);
        return yield* Effect.never;
      }).pipe(Effect.scoped),
      { startImmediately: true },
    );
    yield* Deferred.await(taken);
    expect(yield* health.blocked(MODEL)).toMatchObject({ state: "half_open" });
    yield* Fiber.interrupt(fiber);
    expect(yield* health.list).toMatchObject([{ state: "half_open", failures: 1 }]);
    expect(yield* health.blocked(MODEL)).toBeUndefined();
    const next = yield* take();
    yield* next.healthy;
    expect(yield* health.list).toEqual([]);
  }).pipe(Effect.provide(ProviderHealthMemory)),
);

it.effect("backs off after failed probes and caps the wait at half an hour", () =>
  Effect.gen(function* () {
    const health = yield* ProviderHealth;
    for (const [i, minutes] of [5, 15, 30, 30].entries()) {
      const attempt = yield* take();
      const now = yield* Clock.currentTimeMillis;
      const until = now + Duration.toMillis(Duration.minutes(minutes));
      yield* attempt.failed("transient");
      expect(yield* health.blocked(MODEL)).toMatchObject({ state: "cooling", failures: i + 1, until });
      yield* TestClock.setTime(until);
    }
  }).pipe(Effect.provide(ProviderHealthMemory)),
);

it.effect("keeps auth failures across models until reset, without blocking another provider", () =>
  Effect.gen(function* () {
    const health = yield* ProviderHealth;
    const first = yield* take();
    yield* first.failed("auth");
    yield* TestClock.adjust("2 days");
    const key = { provider: "north", model: null };
    expect(yield* health.blocked(OTHER)).toMatchObject({ ...key, state: "auth_broken", reason: "auth", until: null });
    expect(yield* health.blocked(modelIdOf("south", "a/b"))).toBeUndefined();
    yield* health.reset(key);
    expect(yield* health.list).toEqual([]);
    expect(yield* health.blocked(MODEL)).toBeUndefined();
  }).pipe(Effect.provide(ProviderHealthMemory)),
);

it.effect("ignores a late success after failure and a late failure after manual reset", () =>
  Effect.gen(function* () {
    const health = yield* ProviderHealth;
    const first = yield* take();
    const second = yield* take();
    const third = yield* take();
    yield* first.failed("overloaded");
    yield* second.healthy;
    expect(yield* health.blocked(MODEL)).toMatchObject({ reason: "overloaded" });
    yield* health.reset({ provider: "north", model: MODEL });
    yield* third.failed("quota");
    expect(yield* health.list).toEqual([]);
  }).pipe(Effect.provide(ProviderHealthMemory)),
);

it.effect("never opens the circuit for rejected requests, tools, compaction or stops", () =>
  Effect.gen(function* () {
    const health = yield* ProviderHealth;
    for (const kind of ["prompt", "tool", "context_length", "cancelled"] as const) {
      const attempt = yield* take();
      expect(yield* attempt.failed(kind)).toBeUndefined();
    }
    expect(yield* health.list).toEqual([]);
  }).pipe(Effect.provide(ProviderHealthMemory)),
);

it.effect("a provider sign-in reset does not erase another model's rate limit", () =>
  Effect.gen(function* () {
    const health = yield* ProviderHealth;
    const first = yield* take();
    const issue = yield* first.failed("rate_limit");
    const second = yield* take(OTHER);
    yield* second.failed("auth");
    expect(yield* health.blocked(MODEL)).toMatchObject({ state: "auth_broken" });
    yield* health.reset({ provider: "north", model: null });
    expect(yield* health.blocked(MODEL)).toEqual(issue);
    expect(yield* health.blocked(OTHER)).toBeUndefined();
  }).pipe(Effect.provide(ProviderHealthMemory)),
);

it.effect("accepts steering for the probe, then lets other threads in as soon as the model answers", () =>
  Effect.gen(function* () {
    const health = yield* ProviderHealth;
    yield* (yield* take()).failed("overloaded");
    yield* TestClock.adjust("5 minutes");
    const probe = yield* take();
    const steering = yield* take();
    yield* steering.release;
    expect(yield* health.reserve(MODEL, ANOTHER)).toMatchObject({ _tag: "Blocked" });
    yield* health.answered(THREAD);
    expect(yield* health.list).toEqual([]);
    expect(yield* health.reserve(MODEL, ANOTHER)).toMatchObject({ _tag: "Reserved" });
    expect(yield* probe.failed("transient")).toMatchObject({ failures: 1 });
  }).pipe(Effect.provide(ProviderHealthMemory)),
);

const rate: PendingFailover = {
  id: "first",
  model: MODEL,
  target: modelIdOf("south", "b"),
  name: "B",
  profileId: null,
  reason: "rate_limit",
  until: 30_000,
  deadline: 5_000,
  phase: "waiting",
  trace: [],
  blocked: true,
};

it.effect("keeps failures from live requests when another thread restores its pending decision", () =>
  Effect.gen(function* () {
    const health = yield* ProviderHealth;
    const live = yield* take();
    yield* health.restore(rate);
    yield* live.failed("auth");
    expect(yield* health.blocked(OTHER)).toMatchObject({ reason: "auth" });
    yield* health.reset({ provider: "north", model: null });
    expect(yield* health.blocked(MODEL)).toMatchObject({ until: 30_000 });

    yield* TestClock.setTime(30_000);
    const probe = yield* take();
    yield* health.restore({ ...rate, until: 60_000 });
    yield* health.answered(THREAD);
    yield* probe.healthy;
    expect(yield* health.blocked(MODEL)).toMatchObject({ until: 60_000 });
  }).pipe(Effect.provide(ProviderHealthMemory)),
);

it.effect.each([true, false])("restores cooldowns under a sign-in failure (auth first: %s)", (authFirst) =>
  Effect.gen(function* () {
    const health = yield* ProviderHealth;
    const auth: PendingFailover = { ...rate, id: "second", model: OTHER, reason: "auth", until: null };
    for (const pending of authFirst ? [auth, rate] : [rate, auth]) {
      yield* health.restore(pending);
    }
    yield* health.restore({ ...rate, id: "longer", until: 60_000 });
    yield* health.restore(rate);
    expect(yield* health.blocked(MODEL)).toMatchObject({ reason: "auth" });
    yield* health.reset({ provider: "north", model: null });
    // The server that reset the key is a little ahead of this one.
    yield* health.restore({ ...auth, until: 100 });
    expect(yield* health.blocked(MODEL)).toMatchObject({ reason: "rate_limit", until: 60_000 });
    expect(yield* health.blocked(OTHER)).toBeUndefined();
  }).pipe(Effect.provide(ProviderHealthMemory)),
);

it.effect("a successor keeps provider failures, takes over an abandoned probe and remembers resets", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* fs.makeTempDirectoryScoped();
    const runtime = ProviderHealthLive.pipe(
      Layer.provide(Layer.succeed(DataDirectory, { path })),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_CLUSTER_PORT: "3010" }))),
    );
    const start = Effect.provide(ProviderHealth, runtime);

    const first = yield* start;
    const limit = yield* Effect.provideService(take(), ProviderHealth, first);
    yield* limit.failed("rate_limit", { resetsAt: 100 });
    const refused = yield* Effect.provideService(take(OTHER), ProviderHealth, first);
    yield* refused.failed("auth");

    const second = yield* start;
    expect(yield* second.blocked(OTHER)).toMatchObject({ reason: "auth" });
    yield* second.reset({ provider: "north", model: null });
    expect(yield* second.blocked(MODEL)).toMatchObject({ resetsAt: 100 });
    yield* TestClock.setTime(100);
    expect(yield* second.reserve(MODEL, THREAD)).toMatchObject({ _tag: "Reserved" });

    const third = yield* start;
    expect(yield* third.blocked(OTHER)).toBeUndefined();
    const probe = yield* third.reserve(MODEL, ANOTHER);
    if (probe._tag !== "Reserved") {
      return yield* Effect.die("Expected a probe");
    }
    expect(yield* third.reserve(MODEL, THREAD)).toMatchObject({ _tag: "Blocked" });
    expect(yield* probe.failed("overloaded")).toMatchObject({ failures: 2 });

    const fourth = yield* start;
    expect(yield* fourth.blocked(MODEL)).toMatchObject({ failures: 2 });
    yield* TestClock.adjust("15 minutes");
    yield* Effect.provideService(take(), ProviderHealth, fourth);
    yield* fourth.answered(THREAD);
    expect(yield* (yield* start).list).toEqual([]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
