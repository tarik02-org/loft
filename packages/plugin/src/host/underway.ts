import type { PluginId } from "@loft/domain/Plugin";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

/** How long a plugin that is to stop waits for what it is asked to do now. */
const PATIENCE = "10 seconds";

/** From one start of a plugin until it stops. */
interface Life {
  readonly plugin: PluginId;
  isEnding: boolean;
  readonly over: Deferred.Deferred<void>;
}
interface Call {
  readonly of: Life;
  readonly what: string;
  /** Whether it is lost if the plugin stops: whoever else asks does so again. */
  readonly isForAgent: boolean;
}

/** Counts what plugins are asked to do, so that none is stopped in the middle of it. */
export const makeUnderway = Effect.fn("makeUnderway")(function* () {
  const calls = yield* SubscriptionRef.make<ReadonlyArray<Call>>([]);
  const awaited = yield* SubscriptionRef.make<ReadonlyMap<PluginId, ReadonlyArray<string>>>(new Map());
  const lives = new Map<PluginId, Life>();

  const tell = (plugin: PluginId, left: ReadonlyArray<string>) =>
    SubscriptionRef.updateSome(awaited, (all) => {
      const others = [...all].filter(([id]) => id !== plugin);
      const now = new Map(left.length === 0 ? others : [...others, [plugin, left]]);
      return Equal.equals(all, now) ? Option.none() : Option.some(now);
    });

  return {
    /** What those that are to stop still wait for. */
    awaited: SubscriptionRef.changes(awaited),

    /** Counts for a plugin that starts now. */
    begin: (plugin: PluginId) => {
      lives.set(plugin, { plugin, isEnding: false, over: Deferred.makeUnsafe() });
    },

    /** Counts for one that runs, until it stops. */
    of: (plugin: PluginId) => {
      const life = lives.get(plugin) ?? { plugin, isEnding: true, over: Deferred.makeUnsafe() };
      const counted = <A, E, R>(what: string, effect: Effect.Effect<A, E, R>, isForAgent = false) =>
        Effect.suspend(() => {
          const call: Call = { of: life, what, isForAgent };
          return Effect.acquireUseRelease(
            SubscriptionRef.update(calls, (all) => [...all, call]),
            () => effect,
            () => SubscriptionRef.update(calls, (all) => all.filter((one) => one !== call)),
          );
        });
      return {
        /** It has this to do. What still goes on when the plugin stops ends as the plugin's scope has it. */
        counted,
        /** The same for what can be told so: nothing new begins once the plugin is to stop, and it ends with that. */
        during: <A, E, R, Stopped>(
          what: string,
          effect: Effect.Effect<A, E, R>,
          { refused, cut }: Readonly<Record<"refused" | "cut", Effect.Effect<never, Stopped>>>,
        ) =>
          Effect.suspend((): Effect.Effect<A, E | Stopped, R> =>
            life.isEnding
              ? refused
              : counted(what, Effect.raceFirst(effect, Effect.andThen(Deferred.await(life.over), cut)), true),
          ),
      };
    },

    /** Whether an agent waits for something that it does. */
    isAtWork: (plugin: PluginId) =>
      Effect.map(SubscriptionRef.get(calls), (all) =>
        all.some(({ of, isForAgent }) => isForAgent && of.plugin === plugin),
      ),

    /** Lets nothing new begin, and waits for what goes on, but not for long. */
    rest: Effect.fn("Underway.rest")(function* (plugin: PluginId) {
      const life = lives.get(plugin);
      if (life === undefined) {
        return;
      }
      life.isEnding = true;
      yield* SubscriptionRef.changes(calls).pipe(
        Stream.map((all) => all.flatMap(({ of, what }) => (of === life ? [what] : []))),
        Stream.tap((left) => tell(plugin, left)),
        Stream.takeUntil((left) => left.length === 0),
        Stream.runDrain,
        Effect.timeoutOption(PATIENCE),
      );
      yield* Deferred.succeed(life.over, undefined);
      yield* tell(plugin, []);
    }),
  };
});
export type Underway = Effect.Success<ReturnType<typeof makeUnderway>>;
