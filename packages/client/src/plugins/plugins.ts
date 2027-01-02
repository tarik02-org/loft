import { orAway } from "@loft/plugin/client/ask";
import type { PluginAction } from "@loft/domain/Access";
import { PluginInfo } from "@loft/domain/Plugin";
import type { PluginData, PluginId } from "@loft/domain/Plugin";
import type { FoundPlugin, PluginSource } from "@loft/domain/PluginBuild";
import { ask } from "@loft/plugin/host/ask";
import type { OtherHalf } from "@loft/plugin/client/OtherHalf";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useMemo } from "react";
import { createStore, useStore } from "zustand";

import { queryClient } from "#/connection/client.ts";
import { isAwayNow } from "#/connection/connection.ts";
import { KEYS } from "#/connection/keys.ts";
import { keepLast } from "#/connection/lastRead.ts";
import { connected, following, loft, partOf } from "#/connection/rpc.ts";
import { sendingAgain } from "#/connection/sendingAgain.ts";
import { restingUnseen } from "#/connection/sight.ts";
import { kindOf } from "#/connection/kept.ts";

// Which plugins there are, and which run. What they add is of who draws it.

/** As the server says; nothing until it has said. */
type Infos = ReadonlyArray<PluginInfo> | undefined;
const infos = createStore<{ readonly all: Infos }>(() => ({ all: undefined }));
export const usePluginInfos = (): Infos => useStore(infos, ({ all }) => all);

const NO_ACTIONS: ReadonlyArray<PluginAction> = [];
/** What agents may need leave for with plugins that run, besides calling their tools. */
export const usePluginActions = (): ReadonlyArray<PluginAction> => {
  const all = usePluginInfos();
  return useMemo(() => all?.flatMap(({ actions }) => actions) ?? NO_ACTIONS, [all]);
};

export const pluginData = (id: PluginId): Promise<PluginData> => ask(loft["plugins.data"]({ id }));
export const erasePlugin = (id: PluginId) => orAway(loft["plugins.erase"]({ id }));
export const turnPlugin = (id: PluginId, isOn: boolean) => orAway(loft["plugins.turn"]({ id, isOn }));

/** Looks at the file of a plugin; nothing is added by it. */
export const openPlugin = (file: Uint8Array) => orAway(loft["plugins.open"]({ file }));
/** The same for one that is somewhere; nothing if there is no such repository, or an account is needed to see it. */
export const findPlugin = (source: PluginSource) =>
  orAway(
    loft["plugins.find"]({ source }).pipe(
      Effect.catchTag("NotFound", () => Effect.succeed<FoundPlugin | undefined>(undefined)),
    ),
  );
/** Runs a build that was looked at, or tries one again. With `publisher` its key is trusted from then on, by this name. */
export const takePlugin = (build: string, publisher?: string) =>
  orAway(loft["plugins.take"]({ build, ...(publisher === undefined ? {} : { publisher }) }));
export const distrustPublisher = (fingerprint: string) => orAway(loft["plugins.distrust"]({ fingerprint }));
export const updatePluginItself = (id: PluginId, isOn: boolean) => orAway(loft["plugins.updateItself"]({ id, isOn }));
/** Has one stay in the place of Loft's own, also when that is newer. */
export const keepPlugin = (id: PluginId, isOn: boolean) => orAway(loft["plugins.keep"]({ id, isOn }));
/** Takes one away that did not come with Loft. */
export const removePlugin = (id: PluginId, withData: boolean) =>
  Effect.gen(function* () {
    if (withData) {
      yield* turnPlugin(id, false);
      yield* erasePlugin(id);
    }
    yield* loft["plugins.remove"]({ id });
  }).pipe(orAway);

/** The way from a plugin's half here to the one in the server. */
export const otherHalfOf = (id: PluginId): OtherHalf["Service"] => ({
  connect: (kinds) =>
    Effect.flatMap(sendingAgain(partOf(id), connected.await, kinds), (protocol) => restingUnseen(protocol, kinds)),
});

const LAST = kindOf("plugins", Schema.Array(PluginInfo));
const runningIn = (all: ReadonlyArray<PluginInfo>): ReadonlySet<PluginId> =>
  new Set(all.filter(({ state }) => state._tag === "Running").map(({ id }) => id));

/** Has those run that run in the server, for as long as this does. Without a connection, those that ran there last. */
export const followPlugins = (
  want: (running: ReadonlySet<PluginId>) => Effect.Effect<void>,
  /** Called before that, with all there are, and whether the server has said so itself by now. */
  get: (all: ReadonlyArray<PluginInfo>, isSaid: boolean) => Effect.Effect<void> = () => Effect.void,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const last = isAwayNow() ? yield* LAST.get("") : undefined;
    if (last !== undefined) {
      infos.setState({ all: last });
      yield* Effect.andThen(get(last, false), want(runningIn(last)));
    }
    yield* following(
      () => loft["plugins.watch"](),
      (all) =>
        Effect.andThen(
          Effect.sync(() => {
            infos.setState({ all });
            keepLast("plugins", () => LAST.set("", all));
            // Ways of handing over are there as long as their plugins run.
            void queryClient.invalidateQueries({ queryKey: KEYS.handoverWays });
            void queryClient.invalidateQueries({ queryKey: KEYS.handover });
            // And so are skills.
            void queryClient.invalidateQueries({ queryKey: KEYS.skills });
            void queryClient.invalidateQueries({ queryKey: KEYS.equipment });
          }),
          // Each has its other half in the server, and is nothing without it.
          Effect.andThen(get(all, true), want(runningIn(all))),
        ),
    );
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        infos.setState({ all: undefined });
      }),
    ),
  );
