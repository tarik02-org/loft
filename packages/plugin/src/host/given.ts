import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";

import { Others } from "../Others.ts";
import type { Follower } from "../Others.ts";
import type { AnyTag, Plugin } from "../Plugin.ts";

/** A part of a plugin that waits for a service, or is there with it. */
interface Following {
  readonly key: string;
  readonly begin: Effect.Effect<void>;
  readonly end: Effect.Effect<void>;
}

/** What plugins that run give to others, and the parts of plugins that are there only while something is given. */
export const makeGiven = () => {
  /** By the keys of its tags. */
  const given = new Map<string, unknown>();
  const following = new Set<Following>();
  const followersOf = ({ gives }: Plugin) => [...following].filter(({ key }) => gives.some((tag) => tag.key === key));

  const others = Others.of({
    follow: Effect.fnUntraced(function* <Id, Service>(tag: Context.Key<Id, Service>, follower: Follower<Service>) {
      const around = yield* Effect.scope;
      let part: Scope.Closeable | undefined;
      const one: Following = {
        key: tag.key,
        begin: Effect.gen(function* () {
          const scope = yield* Scope.fork(around);
          part = scope;
          // SAFETY: what is under the key of a tag was given under that tag.
          const service = given.get(tag.key) as Service;
          const exit = yield* Effect.exit(
            Scope.provide(
              Effect.suspend(() => follower(service)),
              scope,
            ),
          );
          if (Exit.isFailure(exit)) {
            yield* Scope.close(scope, exit);
            // The plugin was made to do without.
            yield* Effect.logError("A part of a plugin did not start", { part: tag.key }, exit.cause);
          }
        }),
        end: Effect.suspend(() => (part === undefined ? Effect.void : Scope.close(part, Exit.void))),
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          following.add(one);
        }),
        () => Effect.sync(() => following.delete(one)),
      );
      yield* given.has(tag.key) ? one.begin : Effect.void;
    }),
  });
  return {
    others,
    has: ({ key }: AnyTag) => given.has(key),
    /** Those of a plugin's `uses`. */
    usedBy: ({ uses }: Plugin): Context.Context<never> =>
      Context.makeUnsafe(new Map(uses.map(({ key }) => [key, given.get(key)]))),
    /** A plugin runs, and those that wait for what it gives begin. */
    give: (plugin: Plugin, services: Context.Context<never>) =>
      Effect.suspend(() => {
        for (const { key } of plugin.gives) {
          given.set(key, services.mapUnsafe.get(key));
        }
        return Effect.forEach(followersOf(plugin), ({ begin }) => begin, { discard: true });
      }),
    /** It is about to stop. What others do with it ends first, while it still works. */
    takeBack: (plugin: Plugin) =>
      Effect.suspend(() => {
        for (const { key } of plugin.gives) {
          given.delete(key);
        }
        return Effect.forEach(followersOf(plugin).toReversed(), ({ end }) => end, { discard: true });
      }),
  };
};
