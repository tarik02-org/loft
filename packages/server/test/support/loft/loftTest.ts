import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";

import { MigratedDatabase } from "./migratedDatabase.ts";
import { serverLayer } from "./testServer.ts";
import type { ServerOptions } from "./testServer.ts";

const Base = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, MigratedDatabase);

/** A database and a folder, which outlive the servers that use them. */
class Place extends Context.Service<
  Place,
  { readonly database: Effect.Effect<Context.Context<Layer.Success<typeof Base>>>; readonly dataDir: string }
>()("@loft/server/test/Place") {}

/** That alone. */
const LoftPlace = Layer.effect(
  Place,
  Effect.gen(function* () {
    const base = yield* Effect.context<Layer.Success<typeof Base>>();
    const dataDir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    return { database: Effect.succeed(base), dataDir };
  }),
).pipe(Layer.provideMerge(Base));

const serverIn = (options?: ServerOptions) => Layer.unwrap(Effect.map(Place, (place) => serverLayer(place, options)));

/** Loft itself, in the test's own process, for `layer` of `@effect/vitest`. What is done in it is in `acting.ts`. */
export const LoftTest = (options?: ServerOptions) => Layer.provideMerge(serverIn(options), LoftPlace);

/** Another server on the same database, until the scope closes. */
const anotherServer = (options?: ServerOptions) => Layer.build(Layer.fresh(serverIn(options)));

type Services = Layer.Success<ReturnType<typeof serverIn>>;

/** The one server of a file at a time, which its tests stop and start. */
class Running extends Context.Service<
  Running,
  {
    readonly now: Effect.Effect<Context.Context<Services>>;
    readonly stop: Effect.Effect<void>;
    readonly start: (options?: ServerOptions) => Effect.Effect<void>;
  }
>()("@loft/server/test/Running") {}

/**
 * As `LoftTest`, for files whose tests stop the server and go on with another one, for `layer` too. What is done in a
 * server is done with `onServer`, so that nobody holds on to services of one that is gone.
 */
export const LoftThatStops = (options?: ServerOptions) =>
  Layer.effect(
    Running,
    Effect.gen(function* () {
      const place = yield* Place;
      const all = yield* Effect.scope;
      const started = Effect.fnUntraced(function* (of?: ServerOptions) {
        const scope = yield* Scope.fork(all);
        const services = yield* Layer.build(serverLayer(place, of)).pipe(Scope.provide(scope), Effect.orDie);
        return { scope, services };
      });
      const current = yield* Ref.make(yield* started(options));
      return {
        now: Effect.map(Ref.get(current), ({ services }) => services),
        stop: Effect.flatMap(Ref.get(current), ({ scope }) => Scope.close(scope, Exit.void)),
        start: (of) => Effect.flatMap(started(of), (next) => Ref.set(current, next)),
      };
    }),
  ).pipe(Layer.provideMerge(LoftPlace));

/** Has a server do something. What that forks ends with it. */
const within =
  <S>(services: Context.Context<S>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.flatMap(Effect.forkChild(Effect.provideContext(effect, services)), Fiber.join);

/** Does something in the server that is there now. What it forks ends with it. */
export const onServer = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Running, ({ now }) => Effect.flatMap(now, (services) => within(services)(effect)));
export const stopServer = Effect.flatMap(Running, ({ stop }) => stop);
/** The process stops, and another one starts with what it left. */
export const restart = (options?: ServerOptions) =>
  Effect.flatMap(Running, ({ stop, start }) => Effect.andThen(stop, start(options)));

/** Does something on the database past the servers, also while they do not reach it. */
export const runOutside = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Place, ({ database }) =>
    Effect.flatMap(database, (services) => Effect.provideContext(effect, services)),
  );

/** Another server on the same database, until it is stopped or the scope closes. */
export const startAnother = Effect.fnUntraced(function* (options?: ServerOptions) {
  const scope = yield* Scope.fork(yield* Effect.scope);
  const services = yield* Scope.provide(anotherServer(options), scope);
  return { run: within(services), stop: Scope.close(scope, Exit.void) };
});
