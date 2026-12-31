import type { UpdatableId, Updatables } from "@loft/domain/Updatable";
import type { UpdateMode } from "@loft/domain/Update";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { KindOfThings } from "@loft/plugin/server/Updatables";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** All that Loft works with and that has newer versions, and what becomes of them. */
export class AllUpdates extends Context.Service<
  AllUpdates,
  {
    /** Has things of this kind be among them until the scope closes. */
    readonly add: (kind: KindOfThings) => Effect.Effect<void, never, Scope.Scope>;
    readonly now: Effect.Effect<Updatables>;
    /** Looks for newer versions of all, for a person who asks for it. */
    readonly check: Effect.Effect<void>;
    /**
     * Updates one, once no agent would lose something by that. With `isNow` it waits for none, also if it waits already.
     * Answers at once.
     */
    readonly start: (id: UpdatableId, options: { readonly isNow: boolean }) => Effect.Effect<void, NotFound | Rejected>;
    /** All for which a person has nothing to look at first. Loft itself is the last, as the others end with it. */
    readonly startAll: Effect.Effect<void>;
    readonly say: (kind: string, mode: UpdateMode) => Effect.Effect<void, NotFound>;
  }
>()("@loft/server/updates/AllUpdates") {}
