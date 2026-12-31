import type { PluginId } from "@loft/domain/Plugin";
import type { Thread } from "@loft/domain/Thread";
import type { Rest } from "@loft/plugin/server/Rests";
import type { Return } from "@loft/plugin/server/Returns";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

interface Hook<Of, A> {
  readonly plugin: PluginId;
  readonly run: (of: Of) => Effect.Effect<A>;
}
interface Hooks<Of, A> {
  readonly register: (hook: Hook<Of, A>) => Effect.Effect<void, never, Scope.Scope>;
  readonly all: () => ReadonlyArray<Hook<Of, A>>;
}

/** What plugins do while threads rest, what they say as a person comes back to one, and what they know of any. */
export class RestHooks extends Context.Service<
  RestHooks,
  {
    readonly resting: Hooks<Rest, void>;
    readonly returning: Hooks<Return, boolean>;
    readonly about: Hooks<Thread, ReadonlyArray<string>>;
  }
>()("@loft/server/threads/RestHooks") {}

const makeHooks = <Of, A>(): Hooks<Of, A> => {
  const hooks = new Set<Hook<Of, A>>();
  return {
    register: (hook) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          hooks.add(hook);
        }),
        () => Effect.sync(() => hooks.delete(hook)),
      ),
    all: () => [...hooks],
  };
};

export const RestHooksLive = Layer.sync(RestHooks, () =>
  RestHooks.of({ resting: makeHooks(), returning: makeHooks(), about: makeHooks() }),
);
