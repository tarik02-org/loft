import type { PluginId, PluginInfo, PluginState } from "@loft/domain/Plugin";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { Others } from "../Others.ts";
import type { Plugin } from "../Plugin.ts";
import { makeGiven } from "./given.ts";
import { giverOf, neededBy } from "./needed.ts";
import { underOwnName } from "./ownName.ts";

interface Started {
  readonly plugin: Plugin;
  readonly scope: Scope.Closeable;
  /** What it provides to those that need it. */
  readonly services: Context.Context<never>;
}

const detailOf = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  return ErrorText.of(error);
};

/**
 * Runs plugins in a host, each on its own: one that breaks as it starts takes nothing down but those that need it.
 * All stop with the scope.
 */
export const runPlugins = Effect.fn("runPlugins")(function* <Host, Half extends Plugin = Plugin, PrepareError = never>({
  plugins: atFirst,
  hostOf,
  prepare = () => Effect.void,
  check = () => Effect.void,
  rest = () => Effect.void,
}: {
  readonly plugins: ReadonlyArray<Half>;
  /** What the host has for a plugin. It is asked anew each time that the plugin starts. */
  readonly hostOf: (plugin: Half) => Context.Context<Host>;
  /** What has to be there before the layer of a plugin is built. Typed failures propagate; defects mark the plugin broken. */
  readonly prepare?: (plugin: Half) => Effect.Effect<void, PrepareError, Host | Scope.Scope>;
  /** Looks at what a plugin has added once it has started. It breaks if this does. */
  readonly check?: (plugin: Plugin) => Effect.Effect<void>;
  /** Waits until a plugin that is to stop can. */
  readonly rest?: (id: PluginId) => Effect.Effect<void>;
}) {
  const parent = yield* Effect.scope;
  const turn = yield* Semaphore.make(1);
  let installed = new Map(atFirst.map((plugin) => [plugin.id, plugin]));
  let wanted: ReadonlySet<PluginId> = new Set();
  /** In the order in which they started, so each is after those that it needs. */
  const started = new Map<PluginId, Started>();
  /** Why one did not start. It is not tried again until something about it is different. */
  const broken = new Map<PluginId, string>();
  const given = makeGiven();
  const infos = yield* SubscriptionRef.make<ReadonlyArray<PluginInfo>>([]);

  /** One without which the plugin cannot start now. */
  const missingFor = ({ needs, uses }: Plugin): PluginId | undefined =>
    needs.find(({ id }) => !started.has(id))?.id ?? uses.filter((tag) => !given.has(tag)).map(giverOf)[0];

  const stateOf = (plugin: Plugin): PluginState => {
    if (started.has(plugin.id)) {
      return { _tag: "Running" };
    }
    if (!wanted.has(plugin.id)) {
      return { _tag: "Off" };
    }
    const on = missingFor(plugin);
    return on === undefined ? { _tag: "Broken", detail: broken.get(plugin.id) ?? "" } : { _tag: "Waiting", on };
  };
  const tell = SubscriptionRef.updateSome(infos, (told) => {
    const now = [...installed.values()].map((plugin): PluginInfo => ({
      id: plugin.id,
      name: plugin.name,
      description: plugin.description,
      leaves: plugin.leaves,
      needs: neededBy(plugin),
      state: stateOf(plugin),
      problems: [],
      isByPlace: false,
      tools: [],
      actions: [],
    }));
    return Equal.equals(told, now) ? Option.none() : Option.some(now);
  });

  const start = Effect.fnUntraced(function* (plugin: Half) {
    const { id, gives } = plugin;
    const scope = yield* Scope.fork(parent);
    const services = plugin.needs.reduce<Context.Context<Host | Others>>(
      (all, needed) => Context.merge(all, started.get(needed.id)?.services ?? Context.empty()),
      Context.merge(Context.add(hostOf(plugin), Others, given.others), given.usedBy(plugin)),
    );
    // SAFETY: `makerFor` lets nothing through that needs more than the host and the plugins that it names provide.
    // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context, effecttsgo/unsafe-effect-type-assertion -- a list of plugins cannot say what each needs
    const layer = plugin.layer as Layer.Layer<never>;
    const exit = yield* Effect.exit(
      // What it does from now on is logged with its name.
      Effect.forEach(gives, ({ key }) => underOwnName(id, { what: "what a plugin gives", name: key }, Effect.void), {
        discard: true,
      }).pipe(
        Effect.andThen(
          Scope.provide(
            Effect.suspend(() => prepare(plugin)),
            scope,
          ),
        ),
        Effect.andThen(Layer.buildWithScope(layer, scope)),
        Effect.provideContext(services),
        Effect.tap((made) => {
          // Those that use it would start with nothing in its place.
          const missing = gives.find(({ key }) => !made.mapUnsafe.has(key));
          return missing === undefined
            ? check(plugin)
            : Effect.die(new Error(`It says that it gives ${missing.key}, and does not`));
        }),
        Effect.annotateLogs({ plugin: id }),
        Effect.withSpan("plugin start", { attributes: { "loft.plugin": id } }),
      ),
    );
    if (Exit.isFailure(exit)) {
      yield* Scope.close(scope, exit);
      const failure = Cause.findErrorOption(exit.cause);
      if (Option.isSome(failure)) {
        return yield* Effect.fail(failure.value);
      }
      broken.set(id, detailOf(exit.cause));
      yield* Effect.logError("A plugin did not start", { plugin: id }, exit.cause);
      return;
    }
    started.set(id, { plugin, scope, services: exit.value });
    yield* given.give(plugin, exit.value);
  }, Effect.uninterruptible);

  const stop = Effect.fnUntraced(function* ({ plugin, scope }: Started) {
    started.delete(plugin.id);
    yield* given.takeBack(plugin);
    yield* Scope.close(scope, Exit.void);
    // One may have broken over what this one had, such as a name that only one can have.
    broken.clear();
  }, Effect.uninterruptible);

  /** Whether one that runs may go on: as it is installed now, with all that it needs. */
  const staying = (): ReadonlySet<PluginId> => {
    const stay = new Set<PluginId>();
    for (const [id, { plugin }] of started) {
      if (wanted.has(id) && installed.get(id) === plugin && neededBy(plugin).every((needed) => stay.has(needed))) {
        stay.add(id);
      }
    }
    return stay;
  };

  /** Stops those that do not fit any more, the last to start first, and starts those that can. */
  const settle = Effect.gen(function* () {
    const stay = staying();
    const going = [...started.values()].filter(({ plugin }) => !stay.has(plugin.id));
    yield* Effect.forEach(going, ({ plugin }) => rest(plugin.id), { concurrency: "unbounded", discard: true });
    yield* Effect.forEach(going.toReversed(), stop, { discard: true });
    const next = () =>
      [...installed.values()].find(
        (plugin) =>
          wanted.has(plugin.id) &&
          !started.has(plugin.id) &&
          !broken.has(plugin.id) &&
          missingFor(plugin) === undefined,
      );
    for (let plugin = next(); plugin !== undefined; plugin = next()) {
      yield* start(plugin);
    }
  }).pipe(Effect.ensuring(tell));

  /** One change after another. It goes on to its end, also when whoever wanted it is gone. */
  const change = (apply: () => void) =>
    Effect.andThen(Effect.sync(apply), settle).pipe(
      Semaphore.withPermits(turn, 1),
      Effect.forkIn(parent),
      Effect.flatMap(Fiber.join),
    );

  yield* tell;
  return {
    infos,
    /** Starts and stops plugins until those run that are `wanted`. One that broke before is tried only if it is `again`. */
    want: Effect.fn("runPlugins.want")((ids: ReadonlySet<PluginId>, again?: PluginId, plugins?: ReadonlyArray<Half>) =>
      change(() => {
        // Replace the whole set before settling: a retry compares against what actually started.
        const next = plugins === undefined ? installed : new Map(plugins.map((plugin) => [plugin.id, plugin]));
        for (const id of broken.keys()) {
          if (!ids.has(id) || id === again || next.get(id) !== installed.get(id)) {
            broken.delete(id);
          }
        }
        installed = next;
        wanted = ids;
      }),
    ),
    /** Adds one, or has it take the place of that with its ID. It starts anew then with those that need it, and no other. */
    install: Effect.fn("runPlugins.install")((plugin: Half) =>
      change(() => {
        installed.set(plugin.id, plugin);
        broken.delete(plugin.id);
      }),
    ),
    /** Stops it for good, with those that need it. */
    remove: Effect.fn("runPlugins.remove")((id: PluginId) =>
      change(() => {
        installed.delete(id);
        broken.delete(id);
      }),
    ),
  };
});
