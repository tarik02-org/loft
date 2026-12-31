import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

/** Tools whose answers only repeat what was said elsewhere, by the names that agents call them by. */
export class RepeatingTools extends Context.Service<
  RepeatingTools,
  {
    readonly register: (names: ReadonlyArray<string>) => Effect.Effect<void, never, Scope.Scope>;
    readonly has: (name: string) => boolean;
  }
>()("@loft/server/references/RepeatingTools") {}

export const RepeatingToolsLive = Layer.sync(RepeatingTools, () => {
  const all = new Set<string>();
  return RepeatingTools.of({
    register: (names) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          names.forEach((name) => all.add(name));
        }),
        () =>
          Effect.sync(() => {
            names.forEach((name) => all.delete(name));
          }),
      ),
    has: (name) => all.has(name),
  });
});
