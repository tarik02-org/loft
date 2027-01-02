import { expect, layer } from "@effect/vitest";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { NOTICE } from "../src/Notice.ts";
import { agentOn, ClustersHere } from "./clustersHere.ts";
import { fakeCluster } from "./fakeCluster.ts";
import { named } from "./shop.ts";

const release = (status: "True" | "False" | "Unknown", name = "web") =>
  named("helm.toolkit.fluxcd.io/v2", "HelmRelease", name, {
    status: { conditions: [{ type: "Ready", status, reason: "Said", message: "So it is" }] },
  });
const web = { kind: "helmrelease", name: "web", namespace: "shop" };

const real = Clock.Clock.defaultValue();
const FASTER = 100;
/** The real clock, on which the seconds that a state has to last are short. */
const SOON: Clock.Clock = {
  currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe() * FASTER,
  currentTimeMillis: Effect.map(real.currentTimeMillis, (at) => at * FASTER),
  currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
  currentTimeNanos: real.currentTimeNanos,
  monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
  monotonicTimeNanos: real.monotonicTimeNanos,
  sleep: (duration) => real.sleep(Duration.millis(Duration.toMillis(duration) / FASTER)),
};

const agentAt = Effect.fnUntraced(function* (name: string) {
  const cluster = yield* fakeCluster();
  const agent = yield* agentOn(name, cluster.at);
  yield* cluster.put(release("Unknown"));
  const { loft, thread, watches } = agent;
  return {
    ...cluster,
    ...agent,
    work: Effect.forkScoped(watches.work),
    notices: Effect.map(loft.itemsOf(thread), (items) =>
      items.map(({ item, wakes }) => ({ ...Option.getOrThrow(NOTICE.read(item)), wakes })),
    ),
  };
});

layer(ClustersHere, { excludeTestServices: true, timeout: "1 minute" })("agents that wait for a cluster", (it) => {
  it.effect("are woken once it has come, and nothing is watched before or after", () =>
    Effect.gen(function* () {
      const { notices, put, use, watches, watching, work } = yield* agentAt("wakes");
      yield* work;
      expect(watching()).toBe(0);
      expect((yield* use("watch", { ...web, note: "Tell them" })).text).toContain("Watched. End your turn");
      yield* Effect.sync(watching).pipe(waitUntil("a watch", (open) => open === 1));
      yield* put(release("True"));
      const told = yield* notices.pipe(waitUntil("a notice", (all) => all.length > 0));
      expect(told).toEqual([
        {
          cluster: "wakes",
          resource: "shop/HelmRelease.helm.toolkit.fluxcd.io/web",
          state: "ready",
          note: "Tell them",
          wakes: true,
        },
      ]);
      expect(yield* watches.list()).toEqual([]);
      yield* Effect.sync(watching).pipe(waitUntil("no watch", (open) => open === 0));
    }).pipe(Effect.provideService(Clock.Clock, SOON), Effect.scoped),
  );

  it.effect("share one watch for the same, and hear of it once from two servers", () =>
    Effect.gen(function* () {
      const { cluster, loft, notices, put, requests, thread, use, watches, watching, work } = yield* agentAt("shares");
      const other = yield* loft.thread({ projectId: thread.projectId });
      yield* use("watch", { ...web, note: "One" });
      yield* loft.use(other, "kubernetes__watch", { ...web, cluster: cluster.name, note: "Two" });
      yield* work;
      yield* Effect.sync(watching).pipe(waitUntil("a watch", (open) => open === 1));
      expect(requests.filter((one) => one.includes("watch=true"))).toHaveLength(1);
      // The second server begins while the first has not ended.
      yield* Effect.forkScoped(watches.work);
      yield* Effect.sync(watching).pipe(waitUntil("a second watch", (open) => open === 2));
      yield* put(release("False"));
      yield* Effect.sync(watching).pipe(waitUntil("no watch", (open) => open === 0));
      expect(yield* notices).toMatchObject([{ state: "failed", reason: "Said", note: "One" }]);
      expect(yield* loft.itemsOf(other)).toHaveLength(1);
    }).pipe(Effect.provideService(Clock.Clock, SOON), Effect.scoped),
  );

  it.effect("hear of each failure that lasts until they stop it, also over a break of the connection", () =>
    Effect.gen(function* () {
      const { cut, notices, put, use, watching, work } = yield* agentAt("fails");
      yield* work;
      yield* use("watch", { ...web, on: "failed", note: "Look" });
      yield* Effect.sync(watching).pipe(waitUntil("a watch", (open) => open === 1));
      yield* put(release("False"));
      yield* notices.pipe(waitUntil("a notice", (all) => all.length === 1));
      yield* cut;
      yield* put(release("True"));
      yield* Effect.sync(watching).pipe(waitUntil("a new watch", (open) => open === 1));
      // So long it has to be well, to fail anew.
      yield* Effect.sync(watching).pipe(stays((open) => open === 1));
      yield* put(release("False"));
      yield* notices.pipe(waitUntil("another notice", (all) => all.length === 2));
      expect((yield* use("stop_watching", web)).text).toContain("is no longer watched");
      yield* Effect.sync(watching).pipe(waitUntil("no watch", (open) => open === 0));
    }).pipe(Effect.provideService(Clock.Clock, SOON), Effect.scoped),
  );

  it.effect("keep nothing of the token where a cluster repeats it as a watch fails", () =>
    Effect.gen(function* () {
      const cluster = yield* agentAt("repeats");
      cluster.watchFails.push("no watch for $SENT");
      yield* cluster.use("watch", { ...web, note: "Look" });
      yield* cluster.work;
      const problem = Effect.map(cluster.watches.list(), ([one]) => one?.problem ?? undefined);
      const said = yield* problem.pipe(waitUntil("why it fails", (why) => why !== undefined));
      expect(said).toBe("no watch for Bearer •••");
      yield* cluster.use("stop_watching", web);
    }).pipe(Effect.provideService(Clock.Clock, SOON), Effect.scoped),
  );

  it.effect("hear at once of what is so already, and are not woken while their thread is put away", () =>
    Effect.gen(function* () {
      const { loft, notices, put, thread, use, watches, watching, work } = yield* agentAt("already");
      yield* put(release("True", "done"));
      const done = yield* use("watch", { ...web, name: "done", note: "Go on" });
      expect(done.text).toContain("It is ready now, so nothing is watched.");
      expect(yield* watches.list()).toEqual([]);

      yield* loft.putAway(thread, "thread");
      yield* use("watch", { ...web, note: "Go on" });
      yield* work;
      yield* put(release("True"));
      const quiet = Effect.map(notices, (all) => [watching(), all.length]);
      expect(yield* quiet.pipe(stays(([open, told]) => open === 0 && told === 0))).toEqual([0, 0]);
      yield* loft.putAway(thread, undefined);
      yield* notices.pipe(waitUntil("a notice", (all) => all.length === 1));
    }).pipe(Effect.provideService(Clock.Clock, SOON), Effect.scoped),
  );
});
