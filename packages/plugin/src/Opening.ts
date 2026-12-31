import type { PluginId } from "@loft/domain/Plugin";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { whileThere } from "./Others.ts";
import { Self } from "./Self.ts";

export interface Open<Thing> {
  /** Adds something of a plugin until the scope closes. What cannot be is refused with a defect: the plugin breaks. */
  readonly add: (thing: Thing, by: Self["Service"]) => Effect.Effect<void, never, Scope.Scope>;
}

/**
 * A service that is open for things of one kind: Loft's own, or one that a plugin gives. All that a plugin adds goes when
 * it stops. `More` is what else one can ask it.
 *
 *     export class Skills extends Opening<Skills, WriteSkill>()("@loft/plugin/server/Skills") {}
 *
 *     layer: Skills.add(DREAM)
 */
export const Opening =
  <Id, Thing, More extends object = object>() =>
  <const Key extends string>(key: Key) => {
    const Tag = Context.Service<Id, Open<Thing> & More>()(key);
    const put = Effect.fnUntraced(function* (...things: ReadonlyArray<Thing>) {
      const opening = yield* Tag;
      const self = yield* Self;
      yield* Effect.forEach(things, (thing) => opening.add(thing, self), { discard: true });
    });
    const add = (...things: ReadonlyArray<Thing>) => Layer.effectDiscard(put(...things));
    return Object.assign(Tag, {
      /** In the layer of a plugin: adds these for as long as it runs. */
      add,
      /** The same with one that has to be made first, or several. */
      addMade: <R>(make: Effect.Effect<Thing | ReadonlyArray<Thing>, never, R>) =>
        Layer.effectDiscard(Effect.flatMap(make, (made) => put(...([made].flat() as ReadonlyArray<Thing>)))),
      /** For an opening of a plugin that this one can do without: they are there while that is. */
      addWhileThere: (...things: ReadonlyArray<Thing>) => whileThere(Tag, add(...things)),
      /** The same with one that has to be made first. */
      addMadeWhileThere: <R>(make: Effect.Effect<Thing, never, R>) =>
        whileThere(Tag, Layer.effectDiscard(Effect.flatMap(make, (made) => put(made)))),
      /** For what comes and goes while the plugin runs, such as a server that a person adds: until the scope closes. */
      put,
    });
  };

export interface Added<Thing> {
  readonly by: PluginId;
  readonly thing: Thing;
}

/** Keeps what is added, for a plugin that has an opening itself. */
export const makeAdded = Effect.fnUntraced(function* <Thing>() {
  const there = yield* SubscriptionRef.make<ReadonlyArray<Added<Thing>>>([]);
  return {
    add: ((thing, { id }) => {
      const one = { by: id, thing };
      return Effect.acquireRelease(
        SubscriptionRef.update(there, (all) => [...all, one]),
        () => SubscriptionRef.update(there, (all) => all.filter((other) => other !== one)),
      );
    }) satisfies Open<Thing>["add"],
    /** Those of the plugins that run now. */
    all: SubscriptionRef.get(there),
    /** Now, and whenever there are others. */
    changes: SubscriptionRef.changes(there) satisfies Stream.Stream<ReadonlyArray<Added<Thing>>>,
  };
});
