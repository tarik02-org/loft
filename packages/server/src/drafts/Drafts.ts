import type { DraftNews, DraftsSaved, SaveDraftValue } from "@loft/domain/Draft";
import type { PluginId } from "@loft/domain/Plugin";
import type { PageId } from "@loft/domain/View";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

/** What a person has begun and not sent or saved yet, each by itself and wherever they are. */
export class Drafts extends Context.Service<
  Drafts,
  {
    /** All there is, then what other pages change. */
    readonly watch: (page: PageId) => Stream.Stream<DraftNews>;
    /** Nothing that has words in it goes but by the person: `DraftRpcs` says what becomes of two versions. */
    readonly save: (
      page: PageId,
      values: ReadonlyArray<SaveDraftValue>,
      isLast?: boolean,
    ) => Effect.Effect<DraftsSaved>;
    /** What was filled in for a plugin. Within a transaction of who deletes the rest of it. */
    readonly forgetPlugin: (id: PluginId) => Effect.Effect<void>;
    /** Forgets those that were sent or removed a month ago, and with them which files they had. */
    readonly tidy: Effect.Effect<void>;
  }
>()("@loft/server/drafts/Drafts") {}
