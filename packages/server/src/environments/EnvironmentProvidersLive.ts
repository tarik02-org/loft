import type { ProviderId } from "@loft/domain/Template";
import { pluginOf } from "@loft/domain/Template";
import { isOffText } from "@loft/domain/TurnedOff";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { TurnedOff } from "../equipment/TurnedOff.ts";
import { EnvironmentProviders } from "./EnvironmentProviders.ts";
import { MachineRecords } from "./MachineRecords.ts";

// Loft Microsandbox backs off for up to 20 seconds. Leave time for the handshake too.
const STARTUP = Duration.seconds(30);

interface State {
  readonly registered: ReadonlyMap<ProviderId, EnvironmentProvider>;
  /** What is turned off, by the plugin and the key of its row. */
  readonly off: ReadonlySet<string>;
}

export const makeEnvironmentProviders = Effect.fn("makeEnvironmentProviders")(function* () {
  const until = (yield* Clock.currentTimeMillis) + Duration.toMillis(STARTUP);
  const records = yield* MachineRecords;
  const alreadyAway = new Set(
    (yield* records.alive).flatMap(({ awaySince, spec }) => (awaySince === null ? [] : [spec.provider])),
  );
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

  const registerInProviders = Effect.fnUntraced(function* (provider: EnvironmentProvider) {
    const { id } = provider;
    const away = provider.connecting ? { ...provider, connecting: false } : provider;
    const left = until - (yield* Clock.currentTimeMillis);
    const first = left > 0 && !alreadyAway.has(id) ? provider : away;
    yield* Effect.acquireRelease(
      register((all) => new Map(all).set(id, first)),
      () => register((all) => new Map([...all].filter(([, one]) => one !== provider && one !== away))),
    );
    if (first.connecting) {
      yield* register((all) => (all.get(id) === first ? new Map(all).set(id, away) : all)).pipe(
        Effect.delay(left),
        Effect.forkScoped,
      );
    }
  });

  const all = Effect.map(SubscriptionRef.get(state), (now) =>
    [...now.registered.values()].filter(({ id }) => isOn(now, id)),
  );

  const off = Effect.map(SubscriptionRef.get(state), (now) =>
    [...now.registered.values()].filter(({ id }) => !isOn(now, id)),
  );

  const get: EnvironmentProviders["Service"]["get"] = Effect.fnUntraced(function* (id, options) {
    let now = yield* SubscriptionRef.get(state);
    if (options?.wait !== false && isOn(now, id) && now.registered.get(id)?.connecting) {
      yield* SubscriptionRef.changes(state).pipe(
        Stream.filter((next) => !isOn(next, id) || !next.registered.get(id)?.connecting),
        Stream.runHead,
      );
      now = yield* SubscriptionRef.get(state);
    }
    const provider = now.registered.get(id);
    if (provider === undefined) {
      return yield* new ProviderError({
        reason: "Unavailable",
        detail: `Its plugin (${pluginOf(id)}) isn't available now`,
      });
    }
    const why = isOn(now, id) ? provider.away : isOffText(provider.name);
    return why === undefined ? provider : yield* new ProviderError({ reason: "Unavailable", detail: why });
  });

  const gone = Effect.fnUntraced(function* (provider: EnvironmentProvider) {
    return yield* SubscriptionRef.changes(state).pipe(
      Stream.filter((now) => now.registered.get(provider.id) !== provider || !isOn(now, provider.id)),
      Stream.take(1),
      Stream.runDrain,
    );
  });

  const changes = Stream.map(SubscriptionRef.changes(state), () => undefined);

  return EnvironmentProviders.of({ register: registerInProviders, all, off, get, gone, changes });
});

export const EnvironmentProvidersLive = Layer.effect(EnvironmentProviders, makeEnvironmentProviders());
