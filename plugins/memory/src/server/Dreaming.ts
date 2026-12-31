import type { NewPlace } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { NotFound, Rejected } from "@loft/domain/error";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { DreamPlan, Dreams, DreamWork } from "../Dream.ts";

/** Has agents tidy memories: in all places where something has changed, a few at a time, or in one. */
export class Dreaming extends Context.Service<
  Dreaming,
  {
    readonly state: Effect.Effect<Dreams>;
    /** In how many places it would begin now. */
    readonly changed: Effect.Effect<number>;
    /** Begins in all of them, and answers how many these are. Where one waits or works already, that is all. */
    readonly everywhere: (work: DreamWork | null) => Effect.Effect<number>;
    /** Begins one for a person, who looks on. */
    readonly at: (
      place: NewPlace,
      work: DreamWork | null,
      newId?: string,
    ) => Effect.Effect<ThreadId, NotFound | Rejected>;
    /** The one that a request has begun. */
    readonly begunBy: (newId: string) => Effect.Effect<ThreadId | undefined>;
    readonly plan: (plan: DreamPlan | null) => Effect.Effect<void>;
    /** Does what is due, for as long as the server runs. */
    readonly work: Effect.Effect<never>;
  }
>()("@loft/plugin-memory/server/Dreaming") {}
