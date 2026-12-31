import { Action } from "@loft/domain/Access";
import type { GiveTag, MayAsk, MayAskId, SaveMayAsk, Tagged, TakeTag } from "@loft/domain/MayAsk";
import type { NotFound, Rejected } from "@loft/domain/error";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { WordsPlace } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";

/** What was allowed for a message of somebody. */
export const Done = Schema.Struct({ action: Action, message: WordsPlace });
export type Done = typeof Done.Type;

/** What the person has said that others may ask agents for, and who has which tag. Only somebody who is signed in changes it, and no tool does. */
export class MayAsks extends Context.Service<
  MayAsks,
  {
    /** The one said last first. */
    readonly list: Effect.Effect<ReadonlyArray<MayAsk>>;
    /** For messages of these threads, whichever thread did it, the first one first. */
    readonly done: (threadIds: ReadonlyArray<ThreadId>) => Effect.Effect<ReadonlyArray<Done>>;
    readonly save: (one: SaveMayAsk) => Effect.Effect<void, NotFound | Rejected>;
    readonly remove: (id: MayAskId) => Effect.Effect<void>;
    /** By the tag, and then by the name. */
    readonly tagged: Effect.Effect<ReadonlyArray<Tagged>>;
    readonly giveTag: (one: GiveTag) => Effect.Effect<void>;
    readonly takeTag: (one: TakeTag) => Effect.Effect<void>;
  }
>()("@loft/server/access/MayAsks") {}
