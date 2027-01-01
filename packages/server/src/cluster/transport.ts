/* oxlint-disable effecttsgo/unstable-api-usage -- Effect Cluster is isolated here. */
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as RunnerAddress from "effect/cluster/RunnerAddress";
import * as RunnerHealth from "effect/cluster/RunnerHealth";
import * as Runners from "effect/cluster/Runners";
import * as ShardingConfig from "effect/cluster/ShardingConfig";
import * as SocketRunner from "effect/cluster/SocketRunner";
import * as SqlMessageStorage from "effect/cluster/SqlMessageStorage";
import * as SqlRunnerStorage from "effect/cluster/SqlRunnerStorage";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";
import * as SocketServer from "effect/socket/SocketServer";

import { clusterPort } from "./config.ts";

interface Credentials {
  readonly ca: string;
  readonly cert: string;
  readonly key: string;
}

export const makeServer = (address: { readonly host: string; readonly port: number }, credentials: Credentials) =>
  NodeSocketServer.makeTls({ ...address, ...credentials, requestCert: true, rejectUnauthorized: true });

const clientProtocol = (credentials: Credentials) =>
  Layer.effect(Runners.RpcClientProtocol)(
    Effect.gen(function* () {
      const serialization = yield* RpcSerialization.RpcSerialization;

      return Runners.RpcClientProtocol.of({
        codecFor: serialization.codecFor,
        make: Effect.fnUntraced(function* ({ host, port }) {
          const socket = yield* NodeSocket.makeTls({
            host,
            port,
            ...credentials,
            rejectUnauthorized: true,
            openTimeout: 1000,
            timeout: 5500,
          });
          return yield* RpcClient.makeProtocolSocket().pipe(
            Effect.provideService(Socket.Socket, socket),
            Effect.provideService(RpcSerialization.RpcSerialization, serialization),
          );
        }, Effect.orDie),
      });
    }),
  );

export const transport = Layer.unwrap(
  Effect.gen(function* () {
    const host = yield* Config.NonEmptyString("LOFT_CLUSTER_HOST");
    const port = yield* clusterPort;
    const address = Option.some(new RunnerAddress.RunnerAddress({ host, port }));

    const fs = yield* FileSystem.FileSystem;
    const credentials = {
      ca: yield* fs.readFileString(yield* Config.NonEmptyString("LOFT_CLUSTER_CA")),
      cert: yield* fs.readFileString(yield* Config.NonEmptyString("LOFT_CLUSTER_CERT")),
      key: yield* fs.readFileString(yield* Config.NonEmptyString("LOFT_CLUSTER_KEY")),
    };
    const server = Layer.effect(SocketServer.SocketServer)(makeServer({ host, port }, credentials));
    const health = RunnerHealth.layerPing.pipe(Layer.provide(Runners.layerRpc));
    const config = ShardingConfig.layer({
      runnerAddress: address,
      runnerListenAddress: address,
      shardsPerGroup: 300,
      shardLockExpiration: "12 seconds",
      entityTerminationTimeout: "5 seconds",
      shardLockRefreshInterval: "3 seconds",
      runnerHealthCheckInterval: "3 seconds",
    });

    return SocketRunner.layer.pipe(
      Layer.provide([server, health]),
      Layer.provide(clientProtocol(credentials)),
      Layer.provide(SqlMessageStorage.layer.pipe(Layer.provide(NodeCrypto.layerDigest))),
      Layer.provide(SqlRunnerStorage.layer),
      Layer.provide([config, RpcSerialization.layerSchemaBinary()]),
    );
  }),
);
