import { expect, it } from "@effect/vitest";
import * as Cluster from "@loft/plugin/server/Cluster";
import { ProgramHost } from "@loft/plugin/server/Programs";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";

class Slot extends Context.Service<Slot, Cluster.Binding<string>>()("test/plugin-slot") {}

it.effect("runs a singleton here without a runner and stops it with the listener", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const stopped = yield* Deferred.make<void>();
    const singleton = yield* Cluster.singletons;
    expect(yield* Cluster.runner).toBeUndefined();
    const socket = Effect.acquireRelease(Deferred.succeed(started, undefined), () =>
      Deferred.succeed(stopped, undefined),
    );
    const listener = yield* singleton("local", Effect.andThen(socket, Effect.never)).pipe(Effect.forkScoped);
    yield* Deferred.await(started);
    yield* Fiber.interrupt(listener);
    expect(yield* Deferred.isDone(stopped)).toBe(true);
  }),
);

it.effect("registers once per runner and never unbinds a newer plugin on late unload", () =>
  Effect.gen(function* () {
    const host = yield* Cluster.makeProgramHost();
    const old = yield* Scope.fork(host.scope);
    const current = yield* Scope.fork(host.scope);
    const registrations: Cluster.Binding<string>[] = [];
    const bind = (name: string, scope: Scope.Scope) =>
      Cluster.bind(host, Slot, name, (holder) =>
        Effect.sync(() => {
          registrations.push(holder);
        }),
      ).pipe(Scope.provide(scope));
    yield* bind("first", old);
    yield* bind("first", current);
    yield* Scope.close(old, Exit.void);
    expect(registrations.map((slot) => slot.current)).toEqual(["first"]);
    yield* Scope.close(current, Exit.void);
    expect(registrations.map((slot) => slot.current)).toEqual([undefined]);
    yield* Effect.scopedWith((scope) => bind("third", scope));
    expect(registrations).toHaveLength(1);
    expect(yield* ProgramHost).toBeUndefined();
  }),
);
