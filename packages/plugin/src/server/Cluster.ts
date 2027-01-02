/* oxlint-disable effecttsgo/unstable-api-usage -- Only the runner boundary sees the cluster protocol. */
import type * as Entity from "effect/cluster/Entity";
import * as Sharding from "effect/cluster/Sharding";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Rpc from "effect/rpc/Rpc";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

/** Capture the runner at plugin startup. Interrupting a listener unregisters just its name. */
export const singletons = Effect.gen(function* () {
  const cluster = yield* Effect.serviceOption(Sharding.Sharding);
  return <R>(name: string, work: Effect.Effect<never, never, R>, local = work) =>
    Option.isNone(cluster)
      ? Effect.scoped(local)
      : cluster.value
          .registerSingleton(name, work)
          .pipe(Effect.uninterruptible, Effect.andThen(Effect.never), Effect.scoped);
});

/** Live connections must not passivate, block their own close or replay requests after defects. */
export const runner = Effect.gen(function* () {
  const cluster = yield* Effect.serviceOption(Sharding.Sharding);
  if (Option.isNone(cluster)) {
    return undefined;
  }
  const owner = cluster.value;
  return {
    client: owner.makeClient,
    register: <Name extends string, Calls extends Rpc.Any, Handlers extends Entity.HandlersFrom<Calls>, R>(
      entity: Entity.Entity<Name, Calls>,
      handlers: Effect.Effect<Handlers, never, R>,
    ) =>
      owner.registerEntity(entity, handlers, {
        concurrency: "unbounded",
        disableFatalDefects: true,
        maxIdleTime: Duration.infinity,
      }),
  };
});

export const makeProgramHost = Effect.fn("makeProgramHost")(function* () {
  return { scope: yield* Effect.scope, lock: yield* Semaphore.make(1), registrations: Context.empty() };
});

type Host = Effect.Success<ReturnType<typeof makeProgramHost>>;

export const ProgramHost = Context.Reference<Host | undefined>("@loft/plugin/server/ProgramHost", {
  defaultValue: () => undefined,
});

export class Binding<A> {
  #active: { readonly value: A } | undefined;

  get current() {
    return this.#active?.value;
  }

  attach(value: A) {
    const active = { value };
    this.#active = active;
    return () => {
      if (this.#active === active) {
        this.#active = undefined;
      }
    };
  }
}

/** Register handlers for the runner lifetime. Only the current plugin's implementation lives in its scope. */
export const bind = Effect.fnUntraced(function* <Id, A>(
  host: Host,
  key: Context.Key<Id, Binding<A>>,
  value: A,
  register: (binding: Binding<A>) => Effect.Effect<void, never, Scope.Scope>,
) {
  yield* Effect.acquireRelease(
    Effect.gen(function* () {
      const existing = Context.getOrUndefined(host.registrations, key);
      const binding = existing ?? new Binding<A>();
      if (!existing) {
        yield* Scope.provide(register(binding), host.scope);
        host.registrations = Context.add(host.registrations, key, binding);
      }
      return binding.attach(value);
    }).pipe(Semaphore.withPermits(host.lock, 1)),
    (detach) => Effect.sync(detach),
  );
});
