import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { OwnerStore } from "../auth/OwnerStore.ts";
import { OwnerStoreLive } from "../auth/OwnerStoreLive.ts";
import { Changes } from "../changes/Changes.ts";
import { DeveloperMode } from "./DeveloperMode.ts";
import { Successor } from "./Successor.ts";

export const makeDeveloperMode = Effect.fn("makeDeveloperMode")(function* (isSigned: boolean) {
  const store = yield* OwnerStore;
  const changes = yield* Changes;
  // Whoever runs their own build, or the sources, has it until they say otherwise.
  const said = Effect.map(store.developerMode, (isOn) => isOn ?? !isSigned);
  const mode = yield* SubscriptionRef.make(yield* said);
  const read = Effect.flatMap(said, (isOn) => SubscriptionRef.set(mode, isOn));
  yield* changes.topics.pipe(
    Stream.filter((told) => told.includes("updates")),
    Stream.runForEach(() => read),
    Effect.forkScoped,
  );

  const isOnInMode = SubscriptionRef.get(mode);

  const untilOff = SubscriptionRef.changes(mode).pipe(
    Stream.filter((isOn) => !isOn),
    Stream.take(1),
    Stream.runDrain,
  );

  const turn = Effect.fn("DeveloperMode.turn")(function* (isOn: boolean) {
    yield* store.setDeveloperMode(isOn);
    yield* read;
  });

  return DeveloperMode.of({ isOn: isOnInMode, untilOff, turn });
});

export const DeveloperModeLive = Layer.effect(
  DeveloperMode,
  Effect.flatMap(Successor, ({ own }) => makeDeveloperMode(own?.isSigned === true)),
).pipe(Layer.provide(OwnerStoreLive));
