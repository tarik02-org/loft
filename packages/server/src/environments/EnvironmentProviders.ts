import type { ProviderId } from "@loft/domain/Template";
import type { EnvironmentProvider, ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

/**
 * What makes environments, as far as it is there now. Plugins bring them. One that a person has turned off is as one that is
 * not there: nothing is asked of it, and for its machines time stands still.
 */
export class EnvironmentProviders extends Context.Service<
  EnvironmentProviders,
  {
    /** Until the scope closes. A later one with the same ID takes the place of an earlier. */
    readonly register: (provider: EnvironmentProvider) => Effect.Effect<void, never, Scope.Scope>;
    readonly all: Effect.Effect<ReadonlyArray<EnvironmentProvider>>;
    /** Those that are turned off, for who shows them. */
    readonly off: Effect.Effect<ReadonlyArray<EnvironmentProvider>>;
    /** Waits for the initial connection unless asked for a snapshot. Fails while away. */
    readonly get: (
      id: ProviderId,
      options?: { readonly wait: boolean },
    ) => Effect.Effect<EnvironmentProvider, ProviderError>;
    /** Returns once this one is not there any more, also if another one has its ID by then. */
    readonly gone: (provider: EnvironmentProvider) => Effect.Effect<void>;
    /** That one came or went, or was turned off or on. */
    readonly changes: Stream.Stream<void>;
  }
>()("@loft/server/environments/EnvironmentProviders") {}
