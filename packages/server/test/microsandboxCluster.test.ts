// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { EnvironmentId } from "@loft/domain/Environment";
import { waitUntil } from "@loft/domain/testing/waiting";
import { Servers } from "@loft/plugin-microsandbox/server/Servers";
import { ProgramHost } from "@loft/plugin/server/Programs";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Layer from "effect/Layer";

import { EnvironmentProviders } from "../src/environments/EnvironmentProviders.ts";
import { makeDropConnection } from "./support/dropConnection.ts";
import { joiningRunner, type RunnerServices } from "./support/joiningRunner.ts";
import { endMachines } from "./support/kits/machinery.ts";
import { added, MicrosandboxHere, programHere, wordOf } from "./support/kits/microsandboxHere.ts";

endMachines();

layer(Layer.merge(DatabaseTest, NodeServices.layer), { excludeTestServices: true })((it) => {
  const start = Effect.fnUntraced(function* (services: RunnerServices) {
    return yield* Layer.build(Layer.fresh(MicrosandboxHere)).pipe(
      Effect.provideContext(services),
      Effect.provideService(ProgramHost, { scope: yield* Effect.scope, registrations: Context.empty() }),
    );
  });

  it.effect("stops a relay blocked on its first write when the plugin stops", () =>
    Effect.gen(function* () {
      const { before } = yield* joiningRunner("servers");
      const plugin = yield* Scope.fork(yield* Effect.scope);
      const first = yield* Scope.provide(start(yield* before), plugin);
      const writing = yield* Deferred.make<void>();
      const blocked = Effect.andThen(Deferred.succeed(writing, undefined), Effect.never);
      const socket = Socket.make({
        reader: Effect.succeed({ pull: Effect.never, upgrade: Socket.SocketUpgradeError.unsupported }),
        writer: Effect.succeed({ write: () => blocked, writeAll: () => blocked }),
      });

      const relay = yield* Context.get(first, Servers)
        .hear({ origin: "here", pin: null, ending: Effect.never, socket })
        .pipe(Effect.forkScoped);
      yield* Deferred.await(writing);
      yield* Scope.close(plugin, Exit.void);
      yield* Fiber.join(relay);
    }),
  );

  it.effect("refuses an old sandbox invitation after the shard returns", () =>
    Effect.gen(function* () {
      const { before, after } = yield* joiningRunner("servers");
      const first = yield* Effect.flatMap(before, start);
      const invitation = yield* wordOf.pipe(Effect.provideContext(first));
      yield* Effect.scoped(
        after.pipe(
          Effect.flatMap(start),
          Effect.flatMap((other) => Context.get(other, Servers).uninvite),
        ),
      );
      yield* before;
      const program = yield* programHere.pipe(Effect.provideContext(first));
      const reply = yield* program.stay({ invitation }).pipe(Effect.provideContext(first));
      expect(yield* reply.word).toBe("refuse");
    }),
  );

  it.effect("runs programs from both runners on a sandbox server that called only one", () =>
    Effect.gen(function* () {
      const { drop, transport } = yield* makeDropConnection;
      const { before, after } = yield* joiningRunner("servers", transport);
      const first = yield* Effect.flatMap(before, start);
      expect(yield* Context.get(first, Servers).list).toEqual([]);
      const plugin = yield* Scope.fork(yield* Effect.scope);
      const second = yield* Scope.provide(start(yield* after), plugin);

      const { id, first: session } = yield* added.pipe(Effect.provideContext(first));
      const label = EnvironmentId.make("harbour");
      for (const node of [first, second]) {
        const providers = Context.get(node, EnvironmentProviders);
        yield* providers.all.pipe(
          waitUntil("the server to be there", (all) => all.some((one) => one.id === id && !one.away)),
        );
        const provider = yield* providers.get(id);
        if (node === first) {
          yield* provider.create({
            label,
            image: "test",
            memoryMb: 1024,
            cpus: 1,
            diskGb: 4,
            abandonedAfter: Duration.hours(1),
          });
        }
        expect(yield* provider.list).toContainEqual(expect.objectContaining({ label }));
        const received: number[] = [];
        const program = yield* provider.open(label, ["cat"], {
          stdout: (bytes) => {
            received.push(...bytes);
          },
          stderr: () => {},
        });

        yield* program.write(new Uint8Array([0, 255]));
        if (node === first) {
          yield* drop;
        }
        yield* program.write(new Uint8Array([1]));
        yield* program.closeInput;
        expect(yield* program.exited).toBe(0);
        expect(received).toEqual([0, 255, 1]);
      }

      yield* Scope.close(plugin, Exit.void);
      yield* session.gone;
      yield* Context.get(first, EnvironmentProviders).all.pipe(
        waitUntil("the mirror to stop advertising a live machine", (all) =>
          all.some((one) => one.id === id && one.away !== undefined),
        ),
      );
    }),
  );
});
