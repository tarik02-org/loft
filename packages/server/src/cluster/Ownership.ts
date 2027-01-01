/* oxlint-disable effecttsgo/unstable-api-usage -- Effect Cluster is isolated here. */
import * as NodeClusterSocket from "@effect/platform-node/NodeClusterSocket";
import * as Entity from "effect/cluster/Entity";
import * as RunnerAddress from "effect/cluster/RunnerAddress";
import * as Sharding from "effect/cluster/Sharding";
import * as Rpc from "effect/rpc/Rpc";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import { listen } from "./ingress.ts";

const Owner = Entity.make("LoftOwner", [Rpc.make("resolve", { success: Schema.UndefinedOr(Schema.String) })]);

export const run = Effect.fn("Ownership.run")(function* <E>(
  port: number,
  serve: Effect.Effect<never, E>,
  ingress: { readonly host: string; readonly port: number },
  path: string,
) {
  const address = Option.some(new RunnerAddress.RunnerAddress({ host: "127.0.0.1", port }));
  const cluster = NodeClusterSocket.layer({
    storage: "sql",
    shardingConfig: {
      runnerAddress: address,
      runnerListenAddress: address,
      availableShardGroups: ["default"],
      assignedShardGroups: ["default"],
      shardsPerGroup: 1,
      shardLockExpiration: "12 seconds",
      shardLockRefreshInterval: "3 seconds",
      runnerHealthCheckInterval: "3 seconds",
    },
  });

  const current = yield* Ref.make<string | undefined>(undefined);
  const failed = yield* Deferred.make<never, E>();
  const owner = Owner.toLayer({ resolve: () => Ref.get(current) });

  const active = Effect.gen(function* () {
    if (yield* Deferred.isDone(failed)) {
      return yield* Effect.never;
    }

    yield* Ref.set(current, path);
    return yield* serve;
  }).pipe(
    Effect.onExit((exit) =>
      Effect.gen(function* () {
        yield* Ref.set(current, undefined);
        if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
          yield* Deferred.failCause(failed, exit.cause);
        }
      }),
    ),
  );

  return yield* Effect.gen(function* () {
    const sharding = yield* Sharding.Sharding;
    yield* sharding.registerSingleton("LoftServer", active);

    const client = yield* Owner.client;
    const resolve = client("server").resolve().pipe(Effect.timeout("3 seconds"));
    const serving = yield* listen(ingress.host, ingress.port, resolve);
    return yield* Effect.raceFirst(Fiber.join(serving), Deferred.await(failed));
  }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(owner, cluster)));
});
