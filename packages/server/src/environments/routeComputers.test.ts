// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { EnvironmentId } from "@loft/domain/Environment";
import * as ConfigProvider from "effect/ConfigProvider";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import { tlsFiles } from "../../test/support/clusterTls.ts";
import { freePort } from "../../test/support/localServer.ts";
import { transport } from "../cluster/transport.ts";
import { ComputerLinks } from "./ComputerLinks.ts";
import { routeComputers } from "./routeComputers.ts";

const computer = { id: EnvironmentId.make("harbour"), name: "harbour" };

layer(Layer.mergeAll(DatabaseTest, NodeServices.layer, SecureRandom.layerWebCrypto), { excludeTestServices: true })(
  (it) => {
    it.effect("routes daemon bytes and lets a port answer after input ends on a different runner", () =>
      Effect.gen(function* () {
        const files = yield* tlsFiles;
        const start = Effect.fnUntraced(function* (name: string) {
          const provider = ConfigProvider.fromUnknown({
            ...files,
            LOFT_CLUSTER_HOST: "127.0.0.1",
            LOFT_CLUSTER_PORT: String(yield* freePort),
          });
          const services = yield* Layer.build(transport).pipe(
            Effect.provideService(ConfigProvider.ConfigProvider, provider),
          );
          const answer = yield* Deferred.make<Uint8Array>();
          const local = yield* ComputerLinks.pipe(
            Effect.provide(
              Layer.mock(ComputerLinks, {
                present: Effect.succeed([EnvironmentId.make(name)]),
                transport: () => () => Promise.reject(new Error("unrouted daemon")),
                connect: () =>
                  Effect.succeed({
                    input: Sink.collect<Uint8Array>().pipe(
                      Sink.mapEffect((parts) =>
                        Effect.asVoid(Deferred.succeed(answer, new Uint8Array(parts.flatMap((part) => [...part])))),
                      ),
                    ),
                    output: Stream.fromEffect(Deferred.await(answer)),
                  }),
              }),
            ),
          );
          return yield* routeComputers(local, {
            open: (_environment, _token, events) =>
              Effect.succeed({ write: (bytes) => events.data(bytes), close: () => events.end("done") }),
          }).pipe(Effect.provideContext(services));
        });
        const first = yield* start("one");
        const second = yield* start("two");
        const owner = yield* first.present;
        expect(yield* second.present).toEqual(owner);
        const links = owner[0] === "one" ? second : first;
        const reply = yield* Deferred.make<Uint8Array>();
        const daemon = yield* Effect.promise((signal) =>
          links.transport(computer)(
            "0",
            {
              data: (bytes) => {
                Deferred.doneUnsafe(reply, Effect.succeed(bytes));
              },
              end: () => {},
              log: () => {},
            },
            signal,
          ),
        );
        const bytes = new Uint8Array([0, 255, 1]);
        daemon.write(bytes);
        expect(yield* Deferred.await(reply)).toEqual(bytes);
        yield* Effect.promise(() => Promise.resolve(daemon.close()));
        const port = yield* links.connect(computer, 80);
        yield* Stream.run(Stream.make(bytes), port.input);
        expect(yield* Stream.runCollect(port.output)).toEqual([bytes]);
      }),
    );
  },
);
