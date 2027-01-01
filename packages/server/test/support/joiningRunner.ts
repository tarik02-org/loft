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

/** Start the runner that will keep this shard last, so the first runner must give it up. */
export const joiningRunner = Effect.fnUntraced(function* (entity: string) {
  const files = yield* tlsFiles;
  const host = "127.0.0.1";
  const first = new RunnerAddress.RunnerAddress({ host, port: yield* freePort });
  const second = new RunnerAddress.RunnerAddress({ host, port: yield* freePort });
  const ring = HashRing.addMany(HashRing.make<RunnerAddress.RunnerAddress>(), [first, second]);
  const shards = 300;
  const owner = HashRing.getShards(ring, shards)?.[Math.abs(Hash.string(entity) % shards)];
  const start = Effect.fnUntraced(function* ({ port }: RunnerAddress.RunnerAddress) {
    const provider = ConfigProvider.fromUnknown({ ...files, LOFT_CLUSTER_HOST: host, LOFT_CLUSTER_PORT: String(port) });
    const services = yield* Layer.build(Layer.fresh(transport)).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, provider),
    );
    const runner = Context.get(services, Sharding.Sharding);
    const shard = runner.getShardId(EntityId.make(entity), "default");
    yield* Effect.sync(() => runner.hasShardId(shard)).pipe(waitUntil(`runner ${port} to own ${entity}`, Boolean));
    return services;
  });
  return { before: start(owner === first ? second : first), after: start(owner === first ? first : second) };
});
