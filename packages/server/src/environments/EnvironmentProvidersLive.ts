import type { ProviderId } from "@loft/domain/Template";
import { pluginOf } from "@loft/domain/Template";
import { isOffText } from "@loft/domain/TurnedOff";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { TurnedOff } from "../equipment/TurnedOff.ts";
import { EnvironmentProviders } from "./EnvironmentProviders.ts";

interface State {
  readonly registered: ReadonlyMap<ProviderId, EnvironmentProvider>;
  /** What is turned off, by the plugin and the key of its row. */
  readonly off: ReadonlySet<string>;
}

export const makeEnvironmentProviders = Effect.fn("makeEnvironmentProviders")(function* () {
  const turnedOff = yield* TurnedOff;
  const offNow = Effect.map(
    turnedOff.list,
    (all): ReadonlySet<string> => new Set(all.map(({ page, row }) => `${page} ${row}`)),
  );
  const state = yield* SubscriptionRef.make<State>({ registered: new Map(), off: yield* offNow });
  const isOn = ({ off }: State, id: ProviderId) => !off.has(`${pluginOf(id)} ${id}`);

  yield* turnedOff.changes.pipe(
    Stream.mapEffect(() => offNow),
    Stream.runForEach((off) => SubscriptionRef.update(state, (now) => ({ ...now, off }))),
    Effect.forkScoped,
  );
  const register = (change: (all: ReadonlyMap<ProviderId, EnvironmentProvider>) => State["registered"]) =>
    SubscriptionRef.update(state, (now) => ({ ...now, registered: change(now.registered) }));

  return EnvironmentProviders.of({
    register: (provider) =>
      Effect.acquireRelease(
        register((all) => new Map(all).set(provider.id, provider)),
        () =>
          // Another one may have its place by now.
          register((all) => new Map([...all].filter(([, one]) => one !== provider))),
      ),
    all: Effect.map(SubscriptionRef.get(state), (now) =>
      [...now.registered.values()].filter(({ id }) => isOn(now, id)),
    ),
    off: Effect.map(SubscriptionRef.get(state), (now) =>
      [...now.registered.values()].filter(({ id }) => !isOn(now, id)),
    ),
    get: Effect.fnUntraced(function* (id) {
      const now = yield* SubscriptionRef.get(state);
      const provider = now.registered.get(id);
      if (provider === undefined) {
        return yield* new ProviderError({
          reason: "Unavailable",
          detail: `Its plugin (${pluginOf(id)}) isn't available now`,
        });
      }
      const why = isOn(now, id) ? provider.away : isOffText(provider.name);
      return why === undefined ? provider : yield* new ProviderError({ reason: "Unavailable", detail: why });
    }),
    gone: (provider) =>
      SubscriptionRef.changes(state).pipe(
        Stream.filter((now) => now.registered.get(provider.id) !== provider || !isOn(now, provider.id)),
        Stream.take(1),
        Stream.runDrain,
      ),
    changes: Stream.map(SubscriptionRef.changes(state), () => undefined),
  });
});

export const EnvironmentProvidersLive = Layer.effect(EnvironmentProviders, makeEnvironmentProviders());
