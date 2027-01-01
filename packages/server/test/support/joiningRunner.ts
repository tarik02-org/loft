/* oxlint-disable effecttsgo/unstable-api-usage -- Exercise a real shard move. */
import { waitUntil } from "@loft/domain/testing/waiting";
import * as EntityId from "effect/cluster/EntityId";
import * as RunnerAddress from "effect/cluster/RunnerAddress";
import * as Sharding from "effect/cluster/Sharding";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Hash from "effect/Hash";
import * as HashRing from "effect/HashRing";
import * as Layer from "effect/Layer";

import { transport } from "../../src/cluster/transport.ts";
import { tlsFiles } from "./clusterTls.ts";
import { freePort } from "./localServer.ts";

export type RunnerServices = Context.Context<Sharding.Sharding>;

/** Start the runner that will keep this shard last, so the first runner must give it up. */
export const joiningRunner = (entity: string, joining = transport) =>
  Effect.gen(function* () {
    const files = yield* tlsFiles;
    const host = "127.0.0.1";
    const first = new RunnerAddress.RunnerAddress({ host, port: yield* freePort });
    const second = new RunnerAddress.RunnerAddress({ host, port: yield* freePort });
    const ring = HashRing.addMany(HashRing.make<RunnerAddress.RunnerAddress>(), [first, second]);
    const shards = 300;
    const owner = HashRing.getShards(ring, shards)?.[Math.abs(Hash.string(entity) % shards)];

    const start = ({ port }: RunnerAddress.RunnerAddress, layer = transport) =>
      Effect.gen(function* () {
        const provider = ConfigProvider.fromUnknown({
          ...files,
          LOFT_CLUSTER_HOST: host,
          LOFT_CLUSTER_PORT: String(port),
        });
        const services = yield* Layer.build(Layer.fresh(layer)).pipe(
          Effect.provideService(ConfigProvider.ConfigProvider, provider),
        );
        return services;
      });

    const owns = (port: number) => (services: RunnerServices) => {
      const runner = Context.get(services, Sharding.Sharding);
      const shard = runner.getShardId(EntityId.make(entity), "default");
      return Effect.sync(() => runner.hasShardId(shard)).pipe(waitUntil(`runner ${port} to own ${entity}`, Boolean));
    };

    const initial = owner === first ? second : first;
    const next = owner === first ? first : second;
    const before = yield* Effect.cached(start(initial));
    return {
      before: before.pipe(Effect.tap(owns(initial.port))),
      after: start(next, joining).pipe(Effect.tap(owns(next.port))),
    };
  });
