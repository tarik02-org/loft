import { byItself } from "@loft/utils/byItself";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { createContext, useContext } from "react";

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

/** Ends once the plugin has stopped that the component is of. What it has started for a person is over then too. */
export const StoppedContext = createContext<Effect.Effect<void>>(Effect.never);
