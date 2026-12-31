import type { PluginItem } from "@loft/domain/Thread";
import type { PluginItems, Reading } from "@loft/plugin/server/Items";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type * as Scope from "effect/Scope";

export type ReadingOf = (item: PluginItem) => Option.Option<Reading | null>;

/** The kinds of items that plugins have, for as long as they run. */
export class ItemKinds extends Context.Service<
  ItemKinds,
  {
    readonly register: (items: PluginItems) => Effect.Effect<void, never, Scope.Scope>;
    /** What a model reads of an item, if it is anything; none if nobody knows, as its plugin does not run. */
    readonly readingOf: ReadingOf;
  }
>()("@loft/server/history/ItemKinds") {}
