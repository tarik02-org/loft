import type { BranchId, Item, ItemContent } from "@loft/domain/Thread";
import type { PluginItemKind } from "@loft/domain/Plugin";
import type * as Effect from "effect/Effect";

/** Where an item is, whichever threads show it: a fork shares items with the thread it came from. */
export interface ItemPlace {
  readonly branchId: BranchId;
  readonly position: number;
}

export type ProjectedItem = ItemPlace & Omit<Item, "position">;

export interface Batch {
  /** Whole, each once, and those of a branch in their order. */
  readonly items: ReadonlyArray<ProjectedItem>;
  /** Of the wanted kinds, that no thread shows any more. */
  readonly deleted: ReadonlyArray<ItemPlace>;
}

/**
 * A table that a plugin makes of what threads say. It follows behind: no agent waits for it. After a restart it goes on
 * where it was, and it is told of nothing twice.
 */
export interface Projection {
  readonly name: string;
  /** Goes up when what it makes of items, or which it wants, is not what it was: then it is filled anew. */
  readonly version: number;
  readonly kinds: ReadonlyArray<Exclude<ItemContent["_tag"], "Plugin"> | PluginItemKind>;
  /**
   * One of the plugin's topics that has the table, told also when threads show something else of what it knows: another
   * version of a message, or a fork.
   */
  readonly topic?: string;
  /** Empties the table. */
  readonly clear: Effect.Effect<void>;
  /**
   * Writes what follows from some items. It is a part of the transaction that remembers how far it is, and may run
   * again, so it talks to nothing but the database.
   */
  readonly apply: (batch: Batch) => Effect.Effect<void>;
}
