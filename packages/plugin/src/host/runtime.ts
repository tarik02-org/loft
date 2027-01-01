import { byItself } from "@loft/utils/byItself";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type * as Scope from "effect/Scope";
import { createContext, useContext, useEffect, useEffectEvent } from "react";
import type { DependencyList } from "react";

import { missing } from "./missing.ts";

/** What runs all effects of the app. Nobody imports one: it comes by `RuntimeContext`, so a test has its own. */
export type AppRuntime = ManagedRuntime.ManagedRuntime<never, never>;

/**
 * Makes one, with all of the layer there at once: the first effect has to begin within the press that starts it. What
 * breaks of those that nobody waits for is in the log.
 */
export const makeRuntime = (layer: Layer.Layer<never>): AppRuntime => {
  const runtime = ManagedRuntime.make(layer);
  runtime.runSync(Effect.void);
  return { ...runtime, runFork: (effect, options) => runtime.runFork(byItself(effect), options) };
};

export const RuntimeContext = createContext<AppRuntime | undefined>(undefined);
export const useRuntime = (): AppRuntime => useContext(RuntimeContext) ?? missing();

/** Holds a scope until the component leaves or its dependencies change, even after setup has finished. */
export function useFork(
  effect: () => Effect.Effect<unknown, never, Scope.Scope> | undefined,
  deps: DependencyList,
): void {
  const runtime = useRuntime();
  const begin = useEffectEvent(() => {
    const wanted = effect();
    return wanted && runtime.runFork(Effect.scoped(Effect.andThen(wanted, Effect.never)));
  });
  useEffect(() => {
    const fiber = begin();
    return () => {
      fiber?.interruptUnsafe();
    };
    // oxlint-disable-next-line react/exhaustive-deps -- whoever calls this says them, and lint looks there
  }, deps);
}

/** A press starts work for the window, not just for the component that took it. */
export function useStart(): (effect: Effect.Effect<unknown>) => void {
  const runtime = useRuntime();
  return (effect) => {
    runtime.runFork(effect);
  };
}

/** Ends once the plugin has stopped that the component is of. What it has started for a person is over then too. */
export const StoppedContext = createContext<Effect.Effect<void>>(Effect.never);
