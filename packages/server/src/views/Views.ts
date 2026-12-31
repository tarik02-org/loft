import type { NotFound } from "@loft/domain/error";
import type { PluginId } from "@loft/domain/Plugin";
import type { PageId, SaveViewValue, ViewNews, ViewOwner, ViewsSaved } from "@loft/domain/View";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

/** How a person left the app: what is open, folded, scrolled to and half written. */
export class Views extends Context.Service<
  Views,
  {
    /** All there is, then what other pages change. */
    readonly watch: (owner: ViewOwner, page: PageId) => Stream.Stream<ViewNews, NotFound>;
    /**
     * The last one counts, but of a draft that was written elsewhere too, both are kept: `ViewRpcs` says which one stays.
     * It answers with what became otherwise. Beyond the limits, what was changed longest ago goes, that of closed tabs
     * first.
     */
    readonly save: (
      owner: ViewOwner,
      page: PageId,
      values: ReadonlyArray<SaveViewValue>,
      isLast?: boolean,
    ) => Effect.Effect<ViewsSaved, NotFound>;
    /** What a plugin kept for everywhere. Within a transaction of who deletes the rest of it. */
    readonly forgetPlugin: (id: PluginId) => Effect.Effect<void>;
    /** Forgets what belongs to tabs that were closed a month ago. */
    readonly tidy: Effect.Effect<void>;
  }
>()("@loft/server/views/Views") {}
