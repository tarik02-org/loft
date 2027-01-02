// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { EnvironmentId } from "@loft/domain/Environment";
import { PortLost } from "@loft/plugin/server/PortConnection";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Sink from "effect/Sink";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import { makeDropConnection } from "../../test/support/dropConnection.ts";
import { joiningRunner, type RunnerServices } from "../../test/support/joiningRunner.ts";
import { makeComputerInvitation } from "./computerInvitation.ts";
import { ComputerLinks, type ComputerCall } from "./ComputerLinks.ts";
import { unconnected, wasCut } from "./failures.ts";
import { routeComputers } from "./routeComputers.ts";

const computer = { id: EnvironmentId.make("harbour"), name: "harbour" };

layer(Layer.mergeAll(DatabaseTest, NodeServices.layer, SecureRandom.layerWebCrypto), { excludeTestServices: true })(
  (it) => {
    for (const scenario of ["read", "write", "disconnect"]) {
      it.effect(
        scenario === "disconnect"
          ? "ends an idle daemon when its runner goes away"
          : `ends a daemon on ${scenario} overflow and releases the remote channel without waiting for close`,
        () =>
          Effect.gen(function* () {
            const { before, after } = yield* joiningRunner("computers");
            const local = yield* ComputerLinks.pipe(
              Effect.provide(
                Layer.mock(ComputerLinks, {
                  uninvite: Effect.void,
                  transport: () => expect.unreachable("unrouted daemon"),
                }),
              ),
            );
            const ended = yield* Deferred.make<boolean>();
            const released = yield* Deferred.make<void>();
            const bytes = new Uint8Array(1024);
            const burst = (write: (data: Uint8Array) => void) => {
              for (let i = 0; i < 2048; i++) {
                write(bytes);
              }
            };

            const start = (services: RunnerServices) =>
              routeComputers(local, {
                open: (_environment, _token, events) =>
                  Effect.sync(() => {
                    if (scenario === "read") {
                      burst((chunk) => events.data(chunk));
                      events.end("finished");
                    }

                    return {
                      write: () => events.end("finished"),
                      close: () => {
                        Deferred.doneUnsafe(released, Effect.void);
                      },
                    };
                  }),
              }).pipe(Effect.provideContext(services));

            const links = yield* start(yield* before);
            const connect = Effect.promise((signal) =>
              links.transport(computer)(
                "0",
                {
                  data: () => {},
                  end: (reason) => {
                    Deferred.doneUnsafe(
                      ended,
                      Effect.succeed(
                        wasCut(unconnected({ name: computer.name, target: { _tag: "Computer" } })(reason)),
                      ),
                    );
                  },
                  log: () => {},
                },
                signal,
              ),
            );

            const connected = Effect.andThen(Effect.flatMap(after, start), connect);
            const daemon = yield* scenario === "disconnect" ? Effect.scoped(connected) : connected;

            if (scenario === "write") {
              burst((chunk) => daemon.write(chunk));
            }

            expect(yield* Deferred.await(ended)).toBe(true);
            yield* Deferred.await(released);
            yield* Effect.promise(() => Promise.resolve(daemon.close()));
          }),
      );
    }

    it.effect("does not revive a cancelled computer invitation when its shard returns", () =>
      Effect.gen(function* () {
        const { before, after } = yield* joiningRunner("computers");
        const start = Effect.fnUntraced(function* (services: RunnerServices) {
          const invitation = yield* makeComputerInvitation(Effect.void);
          const local = yield* ComputerLinks.pipe(
            Effect.provide(
              Layer.mock(ComputerLinks, {
                invite: invitation.make,
                transport: () => expect.unreachable("unrouted daemon"),
                uninvite: invitation.end,
                invitation: invitation.now,
              }),
            ),
          );
          return yield* routeComputers(local, { open: () => expect.unreachable("unused") }).pipe(
            Effect.provideContext(services),
          );
        });

        const links = yield* Effect.flatMap(before, start);
        yield* links.invite;
        expect((yield* links.invitation)._tag).toBe("Waiting");
        yield* Effect.scoped(
          after.pipe(
            Effect.flatMap(start),
            Effect.flatMap((other) => other.uninvite),
          ),
        );
        yield* before;
        expect((yield* links.invitation)._tag).toBe("None");
      }),
    );

    it.effect("reports a failed upload even when the port has already ended its output", () =>
      Effect.gen(function* () {
        const { before, after } = yield* joiningRunner("computers");
        const local = yield* ComputerLinks.pipe(
          Effect.provide(
            Layer.mock(ComputerLinks, {
              uninvite: Effect.void,
              transport: () => expect.unreachable("unrouted daemon"),
              connect: () =>
                Effect.succeed({
                  output: Stream.empty,
                  input: Sink.collect<Uint8Array>().pipe(
                    Sink.mapEffect(() => Effect.fail(new PortLost({ cause: "could not flush" }))),
                  ),
                }),
            }),
          ),
        );
        const start = (services: RunnerServices) =>
          routeComputers(local, { open: () => expect.unreachable("unused") }).pipe(Effect.provideContext(services));

        const links = yield* start(yield* before);
        yield* start(yield* after);
        const port = yield* links.connect(computer, 80);
        yield* Stream.runDrain(port.output);

        const result = yield* Effect.flip(Stream.run(Stream.make(new Uint8Array([42])), port.input));
        expect(result._tag).toBe("PortLost");
      }),
    );

    it.effect("keeps the same Link socket in both directions when runners reconnect", () =>
      Effect.gen(function* () {
        const { transport, drop } = yield* makeDropConnection;
        const { before, after } = yield* joiningRunner("computers", transport);
        const heard = yield* Queue.bounded<string | Uint8Array>(4);
        const replies = yield* Queue.bounded<string | Uint8Array>(4);
        const released = yield* Deferred.make<void>();
        const local = yield* ComputerLinks.pipe(
          Effect.provide(
            Layer.mock(ComputerLinks, {
              uninvite: Effect.void,
              transport: () => expect.unreachable("unrouted daemon"),
              serve: Effect.fnUntraced(function* ({ socket }: ComputerCall) {
                yield* Effect.addFinalizer(() => Deferred.succeed(released, undefined));
                const { pull } = yield* socket.reader;
                const { writeAll } = yield* socket.writer;
                yield* writeAll(["challenge"]);
                for (;;) {
                  yield* writeAll(yield* pull);
                }
              }),
            }),
          ),
        );
        const start = (services: RunnerServices) =>
          routeComputers(local, { open: () => expect.unreachable("unused") }).pipe(Effect.provideContext(services));
        const links = yield* start(yield* before);
        yield* start(yield* after);
        const socket = Socket.make({
          reader: Effect.succeed({ pull: Queue.takeAll(heard), upgrade: Socket.SocketUpgradeError.unsupported }),
          writer: Effect.succeed({
            write: () => expect.unreachable("batch only"),
            writeAll: (frames) => Effect.asVoid(Queue.offerAll(replies, frames)),
          }),
        });
        const call = yield* Effect.forkScoped(
          Effect.scoped(links.serve({ socket, origin: "https://example.test", pin: null, address: "127.0.0.1" })),
        );
        expect(yield* Queue.take(replies)).toBe("challenge");
        yield* drop;
        const frames = ["hello", new Uint8Array([0, 1]), "still here"];
        yield* Queue.offerAll(heard, frames);
        expect(yield* Effect.forEach(frames, () => Queue.take(replies))).toEqual(frames);
        yield* Fiber.interrupt(call);
        yield* Deferred.await(released);
      }),
    );

    it.effect("resumes daemon bytes and acknowledges a flushed port EOF after losing its reply", () =>
      Effect.gen(function* () {
        const { transport, drop } = yield* makeDropConnection;
        const { before, after } = yield* joiningRunner("computers", transport);
        const start = Effect.fnUntraced(function* (name: string, services: RunnerServices) {
          const answer = yield* Deferred.make<Uint8Array>();
          const local = yield* ComputerLinks.pipe(
            Effect.provide(
              Layer.mock(ComputerLinks, {
                uninvite: Effect.void,
                present: Effect.succeed([EnvironmentId.make(name)]),
                transport: () => expect.unreachable("unrouted daemon"),
                connect: () =>
                  Effect.succeed({
                    input: Sink.collect<Uint8Array>().pipe(
                      Sink.mapEffect((parts) =>
                        Effect.andThen(
                          drop,
                          Effect.asVoid(Deferred.succeed(answer, new Uint8Array(parts.flatMap((part) => [...part])))),
                        ),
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

        const links = yield* start("one", yield* before);
        expect(yield* links.present).toEqual(["one"]);
        yield* start("two", yield* after);
        expect(yield* links.present).toEqual(["two"]);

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
        yield* drop;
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
