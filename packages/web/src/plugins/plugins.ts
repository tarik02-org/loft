import { followPlugins, otherHalfOf, usePluginInfos } from "@loft/client/plugins/plugins";
import type { PluginTarget } from "@loft/domain/Mention";
import type { PluginId, PluginItemKind } from "@loft/domain/Plugin";
import { Calls } from "@loft/plugin/client/Calls";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { makeShown } from "@loft/plugin/host/shown";
import { Items } from "@loft/plugin/web/Item";
import { Mentions } from "@loft/plugin/web/Mentions";
import { TabKinds } from "@loft/plugin/web/Tab";
import * as Effect from "effect/Effect";
import { useStore } from "zustand";

import { makeBuiltApart } from "#/plugins/builtApart.ts";
import { addedTo, lookedOf } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";
import { showCallsOf } from "@loft/client/timeline/pluginCalls";
import { showNewsOf } from "@loft/client/timeline/pluginNews";

const shown = makeShown({
  otherHalfOf,
  follow: (want, runner) => followPlugins(want, makeBuiltApart(runner)),
});
const { contributed: plugins } = shown;
plugins.subscribe((contributed) => {
  showCallsOf(addedTo(contributed, Calls));
  showNewsOf(addedTo(contributed, Items).map(({ thing }) => thing));
});

/** Why the half in the app did not start, of those where that is so. The server knows only of its own. */
export const useNotStarted = () => useStore(shown.notStarted);

/** What plugins show now, and which there are. */
export const usePlugins = () => ({ infos: usePluginInfos(), contributed: useStore(plugins) });

/** For what is not drawn. */
export const contributedNow = () => plugins.getState();

export const tabOf = (contributed: ReadonlyArray<Contributed>, { plugin, tab }: Pick<TabAddress, "plugin" | "tab">) =>
  addedTo(contributed, TabKinds).find((one) => one.plugin === plugin && one.thing.name === tab)?.thing;
/** For what is not drawn, such as where a tab goes. */
export const tabNow = (address: Pick<TabAddress, "plugin" | "tab">) => tabOf(plugins.getState(), address);
export const useTabOf = (address: Pick<TabAddress, "plugin" | "tab">) => tabOf(usePlugins().contributed, address);

/** What knows the thing that a message speaks of; nothing while the plugin does not run. */
export const mentionOf = (
  contributed: ReadonlyArray<Contributed>,
  { plugin, kind }: Pick<PluginTarget, "plugin" | "kind">,
) => addedTo(contributed, Mentions).find((one) => one.plugin === plugin && one.thing.kind === kind)?.thing;

/** How an item of a plugin looks; nothing while the plugin does not run, or if it says nothing of it. */
export const itemRowOf = (contributed: ReadonlyArray<Contributed>, kind: PluginItemKind) =>
  addedTo(contributed, Items).find(({ thing }) => thing.kind === kind)?.thing;

/** How an opened row of a plugin's tool call looks; nothing while the plugin does not run, or if it says nothing of it. */
export const callViewOf = (contributed: ReadonlyArray<Contributed>, name: string) => {
  for (const { plugin, thing } of lookedOf(contributed, "call")) {
    const View = thing.views[name];
    if (View !== undefined) {
      return { plugin, View };
    }
  }
  return undefined;
};

/** How the row of a call looks that stands by itself; nothing while the plugin does not run, or if it says nothing of it. */
export const callRowOf = (contributed: ReadonlyArray<Contributed>, name: string) => {
  for (const { plugin, thing } of lookedOf(contributed, "call")) {
    const Row = thing.rows?.[name];
    if (Row !== undefined) {
      return { plugin, Row };
    }
  }
  return undefined;
};

/** What knows the things that are rows on the page of a plugin. */
export const rowMentionOf = (contributed: ReadonlyArray<Contributed>, plugin: string) =>
  addedTo(contributed, Mentions).find((one) => one.plugin === plugin && one.thing.row !== undefined);

const untilNone = (isOne: (one: Contributed) => boolean): Effect.Effect<void> =>
  Effect.callback((resume) => {
    const look = (contributed: ReadonlyArray<Contributed>) => {
      if (!contributed.some(isOne)) {
        resume(Effect.void);
      }
    };
    const leave = plugins.subscribe(look);
    look(plugins.getState());
    return Effect.sync(leave);
  });

/** Ends once a plugin has stopped that has added this. */
export const untilGone = (thing: unknown) => untilNone((one) => one.thing === thing);
/** Ends once it has stopped. */
export const untilStopped = (plugin: PluginId) => untilNone((one) => one.plugin === plugin);

/** Whether those that run in the server have started here too, for what looks different without them. */
export const useArePluginsHere = () => useStore(shown.here);

/** Runs plugins for as long as this runs. */
export const runPlugins = Effect.scoped(shown.run);
