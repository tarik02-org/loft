import { expect, it } from "@effect/vitest";
import { ProviderId } from "@loft/domain/Template";
import type { EnvironmentProvider } from "@loft/plugin/server/EnvironmentProvider";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { TurnedOff } from "../equipment/TurnedOff.ts";
import { mayGoOn } from "../machines/machineWork.ts";
import { makeEnvironmentProviders } from "./EnvironmentProvidersLive.ts";
import { MachineRecords } from "./MachineRecords.ts";

const registry = makeEnvironmentProviders().pipe(
  Effect.provide([
    Layer.mock(TurnedOff, { list: Effect.succeed([]), changes: Stream.never }),
    Layer.mock(MachineRecords, { alive: Effect.succeed([]) }),
  ]),
);

const server = (name: string): EnvironmentProvider => ({
  id: ProviderId.make(name),
  name,
  can: { suspend: true, keepsDisk: true },
  gives: [],
  create: () => Effect.die("unexpected create"),
  start: () => Effect.die("unexpected start"),
  cool: () => Effect.die("unexpected cool"),
  destroy: () => Effect.void,
  list: Effect.succeed([]),
  open: () => Effect.die("unexpected open"),
});
const here = server("first");
const pending = { ...here, away: "not here", connecting: true };

it.effect("admits only callers still waiting for the server that called", () =>
  Effect.gen(function* () {
    const providers = yield* registry;
    yield* providers.register(pending);
    const other = server("other");
    yield* providers.register(other);
    const use = providers.get(here.id);
    const stopped = yield* Effect.forkChild(use, { startImmediately: true });
    const waiting = yield* Effect.forkChild(use, { startImmediately: true });
    yield* TestClock.adjust("18 seconds");
    expect(stopped.pollUnsafe()).toBeUndefined();
    yield* Fiber.interrupt(stopped);
    expect(stopped.pollUnsafe()?._tag).toBe("Failure");
    expect(yield* providers.get(other.id)).toBe(other);
    yield* providers.register(here);
    expect(yield* Fiber.join(waiting)).toBe(here);
    yield* providers.register({ ...here, away: "disconnected" });
    expect((yield* Effect.flip(use)).detail).toBe("disconnected");
  }),
);

it.effect("releases late callers and pending wakes at the same startup deadline", () =>
  Effect.gen(function* () {
    const providers = yield* registry;
    yield* TestClock.adjust("10 seconds");
    yield* providers.register(pending);
    const wake = Effect.map(providers.all, ([one]) => mayGoOn({ wanted: "hot" }, one));
    const use = Effect.flip(providers.get(here.id));
    const first = yield* Effect.forkChild(use, { startImmediately: true });
    yield* TestClock.adjust("19 seconds");
    const late = yield* Effect.forkChild(use, { startImmediately: true });
    expect(yield* wake).toBe(false);
    yield* TestClock.adjust("1 second");
    expect(yield* wake).toBe(true);
    expect((yield* Fiber.join(first)).detail).toBe("not here");
    expect((yield* Fiber.join(late)).detail).toBe("not here");
    expect((yield* use).detail).toBe("not here");
    yield* providers.register(here);
    expect(yield* providers.get(here.id)).toBe(here);
  }),
);

it.effect("releases callers when a program is refused", () =>
  Effect.gen(function* () {
    const providers = yield* registry;
    yield* providers.register(pending);
    const result = yield* Effect.forkChild(Effect.flip(providers.get(here.id)), { startImmediately: true });
    yield* providers.register({ ...here, away: "wrong protocol" });
    expect((yield* Fiber.join(result)).detail).toBe("wrong protocol");
  }),
);
