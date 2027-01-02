import { query } from "@loft/database/statements";
import type { PluginId, PluginInfo, PluginState } from "@loft/domain/Plugin";
import type { PluginManifest } from "@loft/domain/PluginBuild";
import type { PluginSigner } from "@loft/domain/PluginSigner";
import { neededBy } from "@loft/plugin/host/needed";
import type { ServerPlugin } from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { Stopping } from "../site/Stopping.ts";
import type { makePluginBuilds, Loaded } from "./builds.ts";
import type { makeFoundPlugins } from "./foundPlugins.ts";
import { PluginStore } from "./PluginStore.ts";
import type { makeSetups } from "./setups.ts";

const codeOf = ({ plugin }: Loaded) => (typeof plugin === "string" ? [] : [plugin]);
interface Seen {
  readonly id: PluginId;
  readonly said: Pick<
    PluginInfo,
    "app" | "comesAlong" | "failed" | "from" | "inPlaceOf" | "isKept" | "newer" | "signer" | "updatesItself" | "version"
  >;
  /** The files that its half in the app begins with. */
  readonly first: ReadonlyArray<string>;
  /** It by itself, if it has no code that could run here: the runner does not know it then. */
  readonly alone: ReadonlyArray<PluginInfo>;
}
const aloneAs = ({ id, name, description, needs }: PluginManifest, state: PluginState): PluginInfo => ({
  id,
  name,
  description,
  needs,
  leaves: null,
  state,
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
});
const seenOf = (
  { manifest, isOwn, inPlaceOf, plugin, app, failed }: Loaded,
  place: Partial<Seen["said"]> | undefined,
  signer: PluginSigner | null,
): Seen => ({
  id: manifest.id,
  said: {
    ...place,
    ...(isOwn ? {} : { version: manifest.version, signer }),
    ...(inPlaceOf === undefined ? {} : { inPlaceOf }),
    ...(app[0] === undefined ? {} : { app: `/assets/${app[0]}` }),
    ...(failed === undefined ? {} : { failed }),
  },
  first: app,
  alone: typeof plugin === "string" ? [aloneAs(manifest, { _tag: "Broken", detail: plugin })] : [],
});
/** One that is there to be turned on, and nothing else yet. */
const notAdded = (manifest: PluginManifest): Seen => ({
  id: manifest.id,
  said: { version: manifest.version, comesAlong: true },
  first: [],
  alone: [aloneAs(manifest, { _tag: "Off" })],
});

/** Plugins of this server, including those that have taken the place of one of Loft's own. */
export const makeInstalled = (own: ReadonlyArray<ServerPlugin>) => {
  let all = own;
  let versions: ReadonlyMap<PluginId, string> = new Map();
  return {
    all: () => all,
    versionOf: (id: PluginId) => versions.get(id),
    withBuilds: (builds: ReadonlyArray<Loaded>) => {
      const others = builds.flatMap(codeOf);
      return [...own.filter(({ id }) => !others.some((plugin) => plugin.id === id)), ...others];
    },
    replace: (plugins: ReadonlyArray<ServerPlugin>, builds: ReadonlyArray<Loaded>) => {
      all = plugins;
      versions = new Map(builds.flatMap(({ manifest, isOwn }) => (isOwn ? [] : [[manifest.id, manifest.version]])));
    },
  };
};

type Installed = ReturnType<typeof makeInstalled>;

interface PluginRunner<E> {
  readonly infos: SubscriptionRef.SubscriptionRef<ReadonlyArray<PluginInfo>>;
  readonly want: (
    ids: ReadonlySet<PluginId>,
    again: PluginId | undefined,
    plugins: ReadonlyArray<ServerPlugin>,
  ) => Effect.Effect<void, E>;
}

/** Has those run that a person wants, each in the newest build that starts. */
export const makeSettling = Effect.fn("makeSettling")(function* <E>({
  installed,
  builds,
  found,
  along,
  setups,
  agentsAt,
  runner: { infos, want },
}: {
  readonly installed: Installed;
  readonly builds: Effect.Success<ReturnType<typeof makePluginBuilds>>;
  readonly found: Effect.Success<ReturnType<typeof makeFoundPlugins>>;
  /** Those that come along with Loft, whether they are added or not. */
  readonly along: ReadonlyArray<PluginManifest>;
  readonly setups: Effect.Success<ReturnType<typeof makeSetups>>;
  readonly agentsAt: (id: PluginId) => Effect.Effect<number>;
  readonly runner: PluginRunner<E>;
}) {
  const store = yield* PluginStore;
  const { isStopping } = yield* Stopping;
  /** The builds of the last time. */
  let last: ReadonlyArray<Loaded> = [];
  /** Publish the runner's state and the matching build information together. */
  const seen = yield* SubscriptionRef.make<{
    readonly all: ReadonlyArray<PluginInfo>;
    readonly more: ReadonlyArray<Seen>;
  }>({ all: [], more: [] });

  const thoseOn = Effect.fnUntraced(function* (plugins: ReadonlyArray<ServerPlugin>) {
    const turned = yield* query(store.turned);
    return new Set(plugins.flatMap(({ id, isOffAtFirst }) => ((turned.get(id) ?? !isOffAtFirst) ? [id] : [])));
  });
  /** How many agents would lose something with it, and with those that need it. */
  const losing = Effect.fnUntraced(function* (id: PluginId) {
    const those = [id, ...installed.all().flatMap((one) => (neededBy(one).includes(id) ? [one.id] : []))];
    return Math.max(...(yield* Effect.forEach(those, agentsAt)));
  });
  /**
   * The build of a plugin that is to run now: the one that runs, for as long as an agent would lose something with it,
   * unless a person wants the next one at once. It is looked again each minute, and the next start of Loft takes it.
   */
  const inItsTime = Effect.fnUntraced(function* (next: Loaded, turned: PluginId | undefined) {
    const { id } = next.manifest;
    const running = last.find(({ manifest }) => manifest.id === id);
    const runs = (yield* SubscriptionRef.get(infos)).some((one) => one.id === id && one.state._tag === "Running");
    if (running === undefined || running.plugin === next.plugin || id === turned || !runs) {
      return next;
    }
    return (yield* losing(id)) > 0 ? running : next;
  });
  /** Has them run as they are stored now. Answers whether one went back to the build before, which is to be looked up. */
  const settleOnce = Effect.fnUntraced(function* (turned: PluginId | undefined) {
    // The version that takes the place of this one brings builds of its own, and an agent that is still at work here would
    // lose the one that it runs on.
    const now = isStopping() ? last : yield* Effect.forEach(yield* builds.all, (one) => inItsTime(one, turned));
    const plugins = installed.withBuilds(now);
    const ids = yield* thoseOn(plugins);
    const said = yield* found.said;
    const ofBuilds = yield* Effect.forEach(now, (one) =>
      Effect.map(builds.signers.shown(one.signedBy), (signer) => seenOf(one, said.get(one.manifest.id), signer)),
    );
    const more = [
      ...ofBuilds,
      ...along.filter(({ id }) => !now.some(({ manifest }) => manifest.id === id)).map(notAdded),
    ];

    // The runner installs the whole set even when a migration has to wait to start one of them.
    const settled = yield* Effect.gen(function* () {
      const applied = yield* Effect.result(want(ids, turned, plugins));
      const all = yield* SubscriptionRef.get(infos);

      last = now;
      installed.replace(plugins, now);
      const next = { all, more };
      yield* SubscriptionRef.updateSome(seen, (told) => (Equal.equals(told, next) ? Option.none() : Option.some(next)));

      yield* Effect.fromResult(applied);
      return all;
    }).pipe(Effect.uninterruptible);

    yield* turned === undefined ? Effect.void : setups.again(turned);
    const states = new Map(settled.map(({ id, state }) => [id, state]));
    const wentBack = yield* Effect.forEach(now, ({ manifest, broke }) => {
      const state = states.get(manifest.id);
      return state?._tag === "Broken" ? broke(state.detail) : Effect.succeed(false);
    });
    return !isStopping() && wentBack.includes(true);
  });

  return {
    seen,
    thoseOn: Effect.suspend(() => thoseOn(installed.all())),
    losing,
    /** One that was `turned` is tried again if it broke. */
    settle: (turned?: PluginId) =>
      Effect.asVoid(Effect.repeat(settleOnce(turned), { while: (hasGoneBack) => hasGoneBack })),
  };
});
