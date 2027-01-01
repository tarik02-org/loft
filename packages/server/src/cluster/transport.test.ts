// @module-tag database
/* oxlint-disable effecttsgo/unstable-api-usage -- Test the Effect Cluster runner protocol. */
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { expect, layer } from "@effect/vitest";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import * as Entity from "effect/cluster/Entity";
import * as RunnerAddress from "effect/cluster/RunnerAddress";
import * as Runners from "effect/cluster/Runners";
import * as Sharding from "effect/cluster/Sharding";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Rpc from "effect/rpc/Rpc";
import * as Socket from "effect/socket/Socket";
import * as SocketServer from "effect/socket/SocketServer";

import { tlsFiles } from "../../test/support/clusterTls.ts";
import { joiningRunner } from "../../test/support/joiningRunner.ts";
import { freePort } from "../../test/support/localServer.ts";
import { makeServer, transport, transportWith } from "./transport.ts";

layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  it.effect("only accepts runners with a trusted client certificate", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const credentials = Effect.gen(function* () {
        const files = yield* tlsFiles;
        return {
          cert: yield* fs.readFileString(files.LOFT_CLUSTER_CERT),
          key: yield* fs.readFileString(files.LOFT_CLUSTER_KEY),
        };
      });
      const trusted = yield* credentials;
      const address = { host: "127.0.0.1", port: yield* freePort };
      const ca = trusted.cert;
      const server = yield* makeServer(address, { ca, ...trusted });

      yield* server
        .run((socket) =>
          Effect.scoped(
            Effect.gen(function* () {
              const pull = yield* Socket.readerBytes(socket);
              yield* pull;
              yield* (yield* socket.writer).write("accepted");
            }),
          ),
        )
        .pipe(Effect.forkScoped);

      const accepted = Effect.fnUntraced(
        function* (client: { readonly cert: string; readonly key: string } | undefined) {
          const socket = yield* NodeSocket.makeTls({ ...address, ca, ...client });
          const read = yield* Socket.readerBytes(socket);
          yield* (yield* socket.writer).write("hello");
          return yield* read;
        },
        Effect.scoped,
        Effect.isSuccess,
      );

      expect(yield* accepted(trusted)).toBe(true);
      expect(yield* accepted(undefined)).toBe(false);
      expect(yield* accepted(yield* credentials)).toBe(false);
    }),
  );
});

layer(Layer.merge(DatabaseTest, NodeServices.layer), { excludeTestServices: true })((it) => {
  it.effect("does not repeat a program request after losing the runner connection before the reply", () =>
    Effect.gen(function* () {
      const dropped = yield* Deferred.make<void>();
      const loseReply = transportWith((address, credentials) =>
        Effect.map(makeServer(address, credentials), (server) =>
          SocketServer.SocketServer.of({
            address: server.address,
            run: (handle) =>
              server.run((socket) =>
                Deferred.isDone(dropped).pipe(
                  Effect.flatMap((done) =>
                    done
                      ? Effect.andThen(second.pollStorage, handle(socket))
                      : Effect.raceFirst(handle(socket), Deferred.await(dropped)),
                  ),
                ),
              ),
          }),
        ),
      );
      const id = "servers";
      const { before, after } = yield* joiningRunner(id, loseReply);
      const owner = Entity.make("LoftMicrosandbox", [Rpc.make("run")]);
      const first = Context.get(yield* before, Sharding.Sharding);
      yield* first.registerEntity(owner, Effect.succeed(owner.of({ run: () => expect.unreachable("wrong owner") })));
      const second: Sharding.Sharding["Service"] = Context.get(yield* after, Sharding.Sharding);
      let calls = 0;
      yield* second.registerEntity(
        owner,
        Effect.succeed(
          owner.of({
            run: () =>
              Effect.gen(function* () {
                calls++;
                if (yield* Deferred.succeed(dropped, undefined)) {
                  return yield* Effect.never;
                }
              }),
          }),
        ),
      );
      const client = (yield* first.makeClient(owner))(id);
      const result = yield* Effect.result(client.run());
      expect(calls).toBe(1);
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "PersistenceError", cause: { _tag: "RunnerUnavailable" } },
      });
    }),
  );

  it.effect("pings the other runner over mutual TLS", () =>
    Effect.gen(function* () {
      const files = yield* tlsFiles;
      const host = "127.0.0.1";
      const start = Effect.fnUntraced(function* () {
        const port = yield* freePort;
        const provider = ConfigProvider.fromUnknown({
          ...files,
          LOFT_CLUSTER_HOST: host,
          LOFT_CLUSTER_PORT: String(port),
        });
        const services = yield* Layer.build(transport).pipe(
          Effect.provideService(ConfigProvider.ConfigProvider, provider),
        );
        return {
          address: new RunnerAddress.RunnerAddress({ host, port }),
          runners: Context.get(services, Runners.Runners),
        };
      });

      const first = yield* start();
      const second = yield* start();
      yield* first.runners.ping(second.address);
      yield* second.runners.ping(first.address);
    }),
  );
});
