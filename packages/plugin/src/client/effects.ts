import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { useEffectEvent } from "react";
import type { DependencyList } from "react";

import { useFork as useHostFork } from "../host/runtime.ts";
import { useGiven } from "../host/services.ts";
import type { Anywhere } from "./services.ts";

// What lives with a component. An effect here cannot fail: one that can says itself what becomes of that.

/**
 * Runs an effect while the component is there, and anew when `deps` change; nothing where it answers `undefined`. What it
 * has in its scope is there as long, also once it has come to its end. Lint knows the `deps` that are lacking.
 */
export function useFork(
  effect: () => Effect.Effect<unknown, never, Anywhere | Scope.Scope> | undefined,
  deps: DependencyList,
): void {
  const given = useGiven();
  useHostFork(() => {
    const wanted = effect();
    return wanted && given(wanted);
  }, deps);
}

/** Has the latest `use` hear all that a stream says while the component is there. */
export function useStream<A>(
  stream: () => Stream.Stream<A, never, Anywhere> | undefined,
  use: (value: A) => void,
  deps: DependencyList,
): void {
  const hear = useEffectEvent(use);
  useFork(() => {
    const wanted = stream();
    return (
      wanted &&
      Stream.runForEach(wanted, (value) =>
        Effect.sync(() => {
          hear(value);
        }),
      )
    );
    // oxlint-disable-next-line react/exhaustive-deps -- as in `useFork`
  }, deps);
}
