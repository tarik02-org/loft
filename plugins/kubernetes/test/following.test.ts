import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import type { Happened } from "../src/server/api/ClusterApi.ts";
import { kindsIn } from "../src/server/api/discovery.ts";
import { refusal } from "../src/server/api/refusal.ts";
import type { ClusterRefusal } from "../src/server/api/refusal.ts";
import { followLasting } from "../src/server/following.ts";
import type { Lasting } from "../src/server/following.ts";
import { takeObject } from "../src/server/object.ts";
import type { KubeObject } from "../src/server/object.ts";

const [release] = kindsIn({
  kind: "APIGroupDiscoveryList",
  items: [
    {
      metadata: { name: "helm.toolkit.fluxcd.io" },
      versions: [
        {
          version: "v2",
          resources: [{ resource: "helmreleases", responseKind: { kind: "HelmRelease" }, scope: "Namespaced" }],
        },
      ],
    },
  ],
});

/** A release that says so of itself, in a version. */
const releaseThat = (
  status: "True" | "False" | "Unknown",
  version: number,
  reason = "Said",
  message = "",
): KubeObject => {
  const object =
    release &&
    takeObject(release, {
      metadata: { name: "web", namespace: "shop", resourceVersion: String(version) },
      status: { conditions: [{ type: "Ready", status, reason, message }] },
    });
  if (object === undefined) {
    throw new Error("This is no release");
  }
  return object;
};
const there = (object: KubeObject): Happened => ({ _tag: "There", object });

/** What is told of a release, whose cluster does what a test says. */
const following = Effect.fnUntraced(function* (first: KubeObject) {
  /** Of the watch that is open. */
  let events = yield* Queue.unbounded<Happened, ClusterRefusal>();
  const told: Array<string> = [];
  const messages: Array<string> = [];
  const troubles: Array<string | null> = [];
  const asked: Array<string> = [];
  let now = first;
  let refused: ClusterRefusal | undefined;
  let forbidden: ClusterRefusal | undefined;
  const api = {
    get: () =>
      Effect.suspend(() => {
        asked.push("get");
        if (forbidden !== undefined) {
          return Effect.fail(forbidden);
        }
        return refused === undefined ? Effect.succeed(now) : Effect.fail(refused);
      }),
    watch: (_: unknown, version: string | undefined) =>
      Stream.unwrap(
        Effect.gen(function* () {
          asked.push(`watch ${version}`);
          events = yield* Queue.unbounded<Happened, ClusterRefusal>();
          return refused === undefined ? Stream.fromQueue(events) : Stream.fail(refused);
        }),
      ),
  };
  yield* Effect.forkScoped(
    followLasting(
      api,
      { kind: first.kind, namespace: "shop", name: "web" },
      (error) => Effect.sync(() => void troubles.push(error?.detail ?? null)),
      (lasting: Lasting) =>
        Effect.sync(() => {
          told.push(lasting._tag === "Failed" ? `Failed ${lasting.reason}` : lasting._tag);
          messages.push(lasting._tag === "Failed" ? lasting.message : "");
        }),
    ).pipe(Effect.catchTag("ClusterRefusal", ({ detail }) => Effect.sync(() => void told.push(`Over: ${detail}`)))),
  );
  yield* TestClock.adjust(0);
  return {
    told,
    messages,
    troubles,
    asked,
    happens: (object: KubeObject) => {
      now = object;
      return Effect.andThen(Queue.offer(events, there(object)), Effect.yieldNow);
    },
    /** What a cluster tells of no change. */
    bookmark: (version: number) =>
      Effect.andThen(Queue.offer(events, { _tag: "Still", resourceVersion: String(version) }), Effect.yieldNow),
    /** The one that is open fails so. */
    breaks: (error: ClusterRefusal) => Queue.fail(events, error),
    /** What is asked from now on fails so, until it is let go on. */
    fails: (error: ClusterRefusal | undefined) => {
      refused = error;
    },
    /** Watches go on, and nothing can be read by itself any more. */
    forbids: (error: ClusterRefusal) => {
      forbidden = error;
    },
    becomes: (object: KubeObject) => {
      now = object;
    },
  };
});

it.effect("a state is told once it lasts, and once for as long as it does", () =>
  Effect.gen(function* () {
    const { happens, told } = yield* following(releaseThat("Unknown", 1));
    yield* TestClock.adjust("1 minute");
    expect(told).toEqual([]);
    yield* happens(releaseThat("False", 2, "UpgradeFailed"));
    yield* TestClock.adjust("10 seconds");
    expect(told).toEqual([]);
    yield* TestClock.adjust("10 seconds");
    expect(told).toEqual(["Failed UpgradeFailed"]);

    // It is well for a moment again and again, as it is tried anew.
    for (let version = 3; version < 9; version += 2) {
      yield* happens(releaseThat("True", version));
      yield* TestClock.adjust("5 seconds");
      yield* happens(releaseThat("False", version + 1, "UpgradeFailed"));
      yield* TestClock.adjust("1 minute");
    }
    expect(told).toEqual(["Failed UpgradeFailed"]);

    yield* happens(releaseThat("True", 10));
    yield* TestClock.adjust("1 minute");
    yield* happens(releaseThat("False", 11, "UpgradeFailed"));
    yield* TestClock.adjust("1 minute");
    expect(told).toEqual(["Failed UpgradeFailed", "Ready", "Failed UpgradeFailed"]);
  }).pipe(Effect.scoped),
);

it.effect("what comes no nearer for minutes is stuck, and what still moves is not", () =>
  Effect.gen(function* () {
    const { happens, told } = yield* following(releaseThat("Unknown", 1, "One"));
    yield* TestClock.adjust("9 minutes");
    yield* happens(releaseThat("Unknown", 2, "Two"));
    yield* TestClock.adjust("9 minutes");
    expect(told).toEqual([]);
    yield* TestClock.adjust("2 minutes");
    expect(told).toEqual(["Failed Stuck"]);
  }).pipe(Effect.scoped),
);

it.effect("a watch goes on where it was after it ends, and after the cluster was away", () =>
  Effect.gen(function* () {
    const { asked, bookmark, breaks, fails, happens, told, troubles } = yield* following(releaseThat("Unknown", 1));
    yield* happens(releaseThat("Unknown", 2));
    yield* bookmark(7);
    const away = refusal("Unreachable", "it doesn't answer");
    fails(away);
    yield* breaks(away);
    // It waits longer each time.
    yield* TestClock.adjust("7 seconds");
    expect(asked).toEqual(["get", "watch 1", "watch 7", "watch 7"]);
    expect(troubles.at(-1)).toBe("it doesn't answer");
    fails(undefined);
    yield* TestClock.adjust("1 second");
    yield* happens(releaseThat("True", 9));
    yield* TestClock.adjust("15 seconds");
    // It looks once more before it tells.
    expect(asked.slice(4)).toEqual(["watch 7", "get"]);
    expect([troubles.at(-1), told]).toEqual([null, ["Ready"]]);
  }).pipe(Effect.scoped),
);

it.effect("nothing is told of what nobody can see, and then only how it is once the cluster is back", () =>
  Effect.gen(function* () {
    const { becomes, breaks, fails, happens, told } = yield* following(releaseThat("Unknown", 1));
    yield* happens(releaseThat("True", 2));
    const away = refusal("Unreachable", "it doesn't answer");
    fails(away);
    yield* breaks(away);
    yield* TestClock.adjust("2 minutes");
    expect(told).toEqual([]);
    becomes(releaseThat("False", 3, "UpgradeFailed"));
    fails(undefined);
    yield* TestClock.adjust("2 minutes");
    expect(told).toEqual(["Failed UpgradeFailed"]);
  }).pipe(Effect.scoped),
);

it.effect("what happened in a gap that the cluster has forgotten is read anew, and not missed", () =>
  Effect.gen(function* () {
    const { asked, becomes, breaks, told } = yield* following(releaseThat("Unknown", 1));
    becomes(releaseThat("True", 90));
    yield* breaks(refusal("Expired", "too old resource version"));
    yield* TestClock.adjust("1 second");
    expect(asked.slice(0, 4)).toEqual(["get", "watch 1", "get", "watch 90"]);
    yield* TestClock.adjust("20 seconds");
    expect(told).toEqual(["Ready"]);
  }).pipe(Effect.scoped),
);

it.effect("what is told is how it is then, and not what was heard last", () =>
  Effect.gen(function* () {
    const { becomes, happens, messages } = yield* following(releaseThat("Unknown", 1));
    yield* happens(releaseThat("False", 2, "UpgradeFailed", "web has no image"));
    // The watch says nothing of it.
    becomes(releaseThat("False", 3, "UpgradeFailed", "proxy has no image"));
    yield* TestClock.adjust("20 seconds");
    expect(messages).toEqual(["proxy has no image"]);
  }).pipe(Effect.scoped),
);

it.effect("where Loft may still watch, but no longer look, it says so and ends", () =>
  Effect.gen(function* () {
    const { forbids, happens, told } = yield* following(releaseThat("Unknown", 1));
    forbids(refusal("Forbidden", "helmreleases is forbidden"));
    yield* happens(releaseThat("True", 2));
    yield* TestClock.adjust("1 minute");
    expect(told).toEqual(["Over: helmreleases is forbidden"]);
  }).pipe(Effect.scoped),
);

it.effect("where Loft may not look any more, it says so and ends", () =>
  Effect.gen(function* () {
    const { asked, breaks, told } = yield* following(releaseThat("Unknown", 1));
    yield* breaks(refusal("Forbidden", "helmreleases is forbidden"));
    yield* TestClock.adjust("10 minutes");
    expect(told).toEqual(["Over: helmreleases is forbidden"]);
    expect(asked).toHaveLength(2);
  }).pipe(Effect.scoped),
);
