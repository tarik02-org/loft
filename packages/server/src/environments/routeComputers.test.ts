// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { EnvironmentId } from "@loft/domain/Environment";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import { joiningRunner } from "../../test/support/joiningRunner.ts";
import { ComputerLinks } from "./ComputerLinks.ts";
import { makeComputerInvitation } from "./computerInvitation.ts";
import { routeComputers } from "./routeComputers.ts";

const computer = { id: EnvironmentId.make("harbour"), name: "harbour" };

layer(Layer.mergeAll(DatabaseTest, NodeServices.layer, SecureRandom.layerWebCrypto), { excludeTestServices: true })(
  (it) => {
    it.effect("does not revive a cancelled computer invitation when its shard returns", () =>
      Effect.gen(function* () {
        const { before, after } = yield* joiningRunner("computers");
        const start = Effect.fnUntraced(function* (startRunner: typeof before) {
          const services = yield* startRunner;
          const invitation = yield* makeComputerInvitation(Effect.void);
          const local = yield* ComputerLinks.pipe(
            Effect.provide(
              Layer.mock(ComputerLinks, {
                invite: invitation.make,
                transport: () => () => Promise.reject(new Error("unrouted daemon")),
                uninvite: invitation.end,
                invitation: invitation.now,
              }),
            ),
          );
          return yield* routeComputers(local, { open: () => Effect.die("unused") }).pipe(
            Effect.provideContext(services),
          );
        });
        const links = yield* start(before);
        yield* links.invite;
        expect((yield* links.invitation)._tag).toBe("Waiting");
        yield* Effect.scoped(Effect.flatMap(start(after), (other) => other.uninvite));
        yield* before;
        expect((yield* links.invitation)._tag).toBe("None");
      }),
    );
    it.effect("routes daemon bytes and lets a port answer after input ends on a different runner", () =>
      Effect.gen(function* () {
        const { before, after } = yield* joiningRunner("computers");
        const start = Effect.fnUntraced(function* (name: string, startRunner: typeof before) {
          const services = yield* startRunner;
          const answer = yield* Deferred.make<Uint8Array>();
          const local = yield* ComputerLinks.pipe(
            Effect.provide(
              Layer.mock(ComputerLinks, {
                uninvite: Effect.void,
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
        const links = yield* start("one", before);
        expect(yield* links.present).toEqual(["one"]);
        yield* start("two", after);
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
