import type { ByHand, ByHandId, Longer } from "@loft/domain/ByHand";
import type { Saying } from "@loft/domain/Permission";
import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { MarkedPlace } from "../history/MarkStore.ts";

/** A place that has a say in a call. */
export interface PlaceOfWork {
  /** With all that it is inside of, from the top. */
  readonly projectIds: ReadonlyArray<ProjectId>;
  readonly zoneId: ZoneId;
}
/** What counts for a call of all that was said by hand. */
export interface SaidHere {
  /** What was said for one of the places, from the farthest to the nearest, which is the work itself. */
  readonly keptAt: (place: PlaceOfWork) => ReadonlyArray<ReadonlyArray<Saying>>;
  /** For the turn of the call, whoever has a hand in that. */
  readonly forTurn: ReadonlyArray<Saying>;
}

/** What people said for more than once, where Loft asked them. */
export class SaidByHand extends Context.Service<
  SaidByHand,
  {
    /** All that holds now, but for what is for a turn. */
    readonly list: Effect.Effect<ReadonlyArray<ByHand>>;
    readonly here: (call: MarkedPlace, places: ReadonlyArray<PlaceOfWork>) => Effect.Effect<SaidHere>;
    /**
     * What a person says for longer about what a call wants. It is kept with the answer, and not by the call that waits
     * for it: that may take up its answer again after a restart, when this was taken back since.
     */
    readonly say: (call: MarkedPlace, longer: Longer, word: ByHand["word"]) => Effect.Effect<void>;
    /** Nothing if it does not hold any more. */
    readonly takeBack: (id: ByHandId) => Effect.Effect<void>;
  }
>()("@loft/server/access/SaidByHand") {}
