import type { Stored } from "@loft/database/Store";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

/** Something that was read, and which version of it. Another version of Loft may have kept it in another form. */
export const KeptDocument = Schema.Struct({ version: Schema.String, data: Schema.Unknown });
export type KeptDocument = typeof KeptDocument.Type;

/** How it is with asking models.dev, for all servers on the database. */
export const Refreshing = Schema.Struct({
  isOn: Schema.Boolean,
  isDue: Schema.Boolean,
  /** When all was read the last time. */
  refreshedAt: Schema.NullOr(Schema.Date),
  /** Why not all was read since. */
  problem: Schema.NullOr(Schema.String),
});
export type Refreshing = typeof Refreshing.Type;

/** What was read of models.dev since the snapshot, and when it is asked again. */
export class KnowledgeStore extends Context.Service<
  KnowledgeStore,
  {
    /** What was read after a time, by its name, and when, which is another text each time. */
    readonly readSince: (taken: string) => Stored<ReadonlyArray<{ readonly name: string; readonly at: string }>>;
    readonly document: (name: string) => Stored<KeptDocument | undefined>;
    /** In the place of the version before. */
    readonly keep: (name: string, version: string, json: string) => Stored<void>;
    readonly refreshing: Stored<Refreshing | undefined>;
    readonly turn: (isOn: boolean) => Stored<void>;
    /** Somebody asks now: it is due again in an hour, unless they say how it ended. */
    readonly begin: Stored<void>;
    /** Without a problem it is due again in a day. */
    readonly end: (problem: string | null) => Stored<void>;
  }
>()("@loft/plugin-models-dev/server/KnowledgeStore") {}
