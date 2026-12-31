import type { PluginItemKind } from "@loft/domain/Plugin";
import type { PluginItem } from "@loft/domain/Thread";
import type * as Schema from "effect/Schema";
import * as Option from "effect/Option";

import type { ItemKind } from "../ItemKind.ts";
import { Opening } from "../Opening.ts";

/** What a model reads of an item. */
export interface Reading {
  /** What the agent or the person wanted to do then: the only part that it may take as an instruction. */
  readonly notes: ReadonlyArray<string>;
  /** What happened, short: all of it may be strangers' words, and is marked as such. */
  readonly data: Schema.Json;
}

/** Items of a kind of the plugin. How they look is said by the app's half. */
export interface PluginItems {
  readonly kind: PluginItemKind;
  /** `null` if no model has to know of it, and none if the item cannot be read any more. */
  readonly reading: (item: PluginItem) => Option.Option<Reading | null>;
}

/** Kinds of items that the plugin puts into threads: `readAs`. */
export class Items extends Opening<Items, PluginItems>()("@loft/plugin/server/Items") {}

/** Says what a model reads of items of a kind; nothing if it need not know of them. */
export const readAs = <Data>(kind: ItemKind<Data>, reading: (data: Data) => Reading | null): PluginItems => ({
  kind: kind.id,
  reading: (item) => Option.map(kind.read(item), reading),
});
