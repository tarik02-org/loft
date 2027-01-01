// @module-tag database
/* oxlint-disable effecttsgo/unstable-api-usage -- Effect Cluster */
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as MessageStorage from "effect/cluster/MessageStorage";
import * as RunnerAddress from "effect/cluster/RunnerAddress";
import * as RunnerHealth from "effect/cluster/RunnerHealth";
import * as Runners from "effect/cluster/Runners";
import * as SqlRunnerStorage from "effect/cluster/SqlRunnerStorage";
import * as Sharding from "effect/cluster/Sharding";
import * as ShardingConfig from "effect/cluster/ShardingConfig";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import { makeListener } from "../src/contract/connectionRows.ts";
import { connectionRowsTest, NOT_HELD } from "../src/testing/connectionRowsTest.ts";
import type { HeldRow } from "../src/testing/connectionRowsTest.ts";

const ids = Array.from({ length: 32 }, (_, i) => `row-${i}-telegram`);

const fixture = () => {
  const active = new Map<string, number>();
  const overlaps: string[] = [];
  const rows = new Map<string, HeldRow>(ids.map((id) => [id, NOT_HELD]));

  const listeners = Effect.fnUntraced(function* (port: number) {
    const listen = yield* makeListener("telegram", connectionRowsTest(rows));

    for (const id of ids) {
      yield* listen(
        id,
        Effect.sync(() => {
          if (active.has(id)) {
            overlaps.push(id);
          }
          active.set(id, port);
        }).pipe(Effect.andThen(Effect.never), Effect.ensuring(Effect.sync(() => active.delete(id)))),
      ).pipe(Effect.forkScoped);
    }
  });

  return { active, overlaps, listeners };
};

it.effect("without a cluster the listener still waits for the database lease", () =>
  Effect.gen(function* () {
    const { active, listeners, overlaps } = fixture();
    const first = yield* Scope.fork(yield* Effect.scope);

    yield* Scope.provide(listeners(9001), first);
    yield* TestClock.adjust("1 second");
    yield* listeners(9002);
    yield* TestClock.adjust("10 seconds");
    expect(new Set(active.values())).toEqual(new Set([9001]));

    yield* Scope.close(first, Exit.void);
    yield* TestClock.adjust("10 seconds");
    expect(new Set(active.values())).toEqual(new Set([9002]));
    expect(active.size).toBe(ids.length);
    expect(overlaps).toEqual([]);
  }),
);

it.effect("moves individual listeners between runners and releases registrations on reload", () =>
  Effect.gen(function* () {
    const { active, listeners, overlaps } = fixture();
    const ready = (count: number) =>
      Effect.sync(() => Array.from(active.values())).pipe(
        passing("2 seconds"),
        waitUntil(
          `all listeners on ${count} runners`,
          (ports) => ports.length === ids.length && new Set(ports).size === count,
        ),
      );

    const start = Effect.fnUntraced(function* (port: number) {
      const scope = yield* Scope.fork(yield* Effect.scope);
      const runner = Sharding.layer.pipe(
        Layer.provide(Runners.layerNoop),
        Layer.provide([SqlRunnerStorage.layer, MessageStorage.layerNoop, RunnerHealth.layerNoop]),
        Layer.provide(
          ShardingConfig.layer({
            runnerAddress: Option.some(new RunnerAddress.RunnerAddress({ host: "localhost", port })),
          }),
        ),
      );
      const services = yield* Layer.build(runner).pipe(Scope.provide(scope));

      const load = Effect.fnUntraced(function* () {
        const plugin = yield* Scope.fork(scope);
        yield* listeners(port).pipe(Effect.provideContext(services), Scope.provide(plugin));
        return plugin;
      });

      return { stop: Scope.close(scope, Exit.void), plugin: yield* load(), load };
    });

    const first = yield* start(9001);
    yield* ready(1);
    expect(active.size).toBe(ids.length);

    const second = yield* start(9002);
    yield* ready(2);
    expect(new Set(active.values())).toEqual(new Set([9001, 9002]));
    expect(active.size).toBe(ids.length);

    yield* first.stop;
    yield* ready(1);
    expect(active.size).toBe(ids.length);
    expect(new Set(active.values())).toEqual(new Set([9002]));

    yield* Scope.close(second.plugin, Exit.void);
    expect(active.size).toBe(0);

    yield* second.load();
    yield* ready(1);
    expect(active.size).toBe(ids.length);
    expect(overlaps).toEqual([]);

    yield* second.stop;
    expect(active.size).toBe(0);
  }).pipe(Effect.provide(DatabaseTest)),
);
