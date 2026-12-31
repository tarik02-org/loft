import type { Stored } from "@loft/database/Store";
import { DraftId, DraftKind } from "@loft/domain/Draft";
import type { PluginId } from "@loft/domain/Plugin";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

import type { Kept } from "./settled.ts";

export const StoredDraft = Schema.Struct({
  id: DraftId,
  kind: DraftKind,
  /** JSON as text, as `others`. None of one that was removed. */
  value: Schema.NullOr(Schema.String),
  others: Schema.NullOr(Schema.String),
});
export type StoredDraft = typeof StoredDraft.Type;

/** The table `drafts`. One that was removed is there for a while, with what it was, and with the files that it had. */
export class DraftStore extends Context.Service<
  DraftStore,
  {
    /** But for those that were removed. */
    readonly all: Stored<ReadonlyArray<StoredDraft>>;
    /** These, also removed ones, which nobody else changes until the transaction is over. */
    readonly locked: (ids: ReadonlyArray<DraftId>) => Stored<ReadonlyArray<StoredDraft>>;
    /** Also one that was removed. */
    readonly put: (draft: Pick<StoredDraft, "id" | "kind"> & Kept & { readonly value: string }) => Stored<void>;
    readonly remove: (id: DraftId) => Stored<void>;
    /** All that was filled in for a plugin. */
    readonly forgetPlugin: (id: PluginId) => Stored<void>;
    /** Those that were removed so long ago. */
    readonly forgetRemoved: (after: Duration.Duration) => Stored<void>;
  }
>()("@loft/server/drafts/DraftStore") {}
