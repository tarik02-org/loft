import * as Layer from "effect/Layer";

import type { ClientServices } from "../client/ClientPlugin.ts";
import { makerFor } from "../Plugin.ts";
import type { AnyTag, Plugin, PluginOptions } from "../Plugin.ts";
import type { Abouts } from "./About.ts";
import type { Blocks } from "./Blocks.ts";
import type { Commands } from "./Commands.ts";
import type { Entries } from "./Entries.ts";
import type { FolderChanges } from "./FolderChanges.ts";
import type { FolderWays } from "./FolderWays.ts";
import type { Hints } from "./Hints.ts";
import type { Items } from "./Item.tsx";
import type { Listed } from "./Listed.ts";
import type { Looks } from "./Looks.ts";
import type { Mentions } from "./Mentions.ts";
import type { Connections } from "./Connections.ts";
import type { EnvironmentServers } from "./EnvironmentServers.ts";
import type { Pages } from "./Pages.ts";
import type { StorageKinds } from "./StorageKinds.ts";
import type { Suggestions } from "./Suggestions.ts";
import type { TabKinds } from "./Tab.tsx";

/** What the app has for its plugins. */
export type WebServices =
  | ClientServices
  | Abouts
  | Blocks
  | Commands
  | Entries
  | Hints
  | Items
  | Listed
  | Looks
  | Mentions
  | Connections
  | EnvironmentServers
  | FolderChanges
  | FolderWays
  | Pages
  | StorageKinds
  | Suggestions
  | TabKinds;

export const make = makerFor<WebServices>();

/** What a plugin draws, on top of what its `client/` knows: the layer has what that gives. */
export const drawn = <
  Known,
  Provides,
  const Uses extends ReadonlyArray<AnyTag> = readonly [],
  const Gives extends ReadonlyArray<AnyTag> = readonly [],
>(
  client: Plugin<Known>,
  {
    uses,
    gives,
    layer,
  }: Pick<PluginOptions<Known | WebServices, Provides, readonly [], Uses, Gives>, "gives" | "layer" | "uses">,
): Plugin<Known | Provides> => ({
  ...client,
  uses: [...client.uses, ...(uses ?? [])],
  gives: [...client.gives, ...(gives ?? [])],
  // What it needs beyond the services of the app is what the client's part gives: `layer` was checked for that.
  // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- a plugin that was made does not say what it needs
  layer: Layer.provideMerge(layer, client.layer),
});
