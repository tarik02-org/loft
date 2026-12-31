import type { Held } from "@loft/domain/Level";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Thread } from "@loft/domain/Thread";
import type { Known } from "@loft/domain/Who";
import type { Mark } from "../history/Mark.ts";
import type { MarkedPlace } from "../history/MarkStore.ts";
import type { Within } from "./within.ts";

/** What an agent is told and reaches while somebody outside has a hand in what it does. */
export interface Ceiling extends Within {
  /** The names of the accesses and people, for the person. */
  readonly programs: ReadonlyArray<string>;
}

/** What a message would do to the thread that it is for, by the names of levels. */
export interface Lowering {
  readonly from: string;
  readonly to: ReadonlyArray<string>;
}

/**
 * What agents may do of what they could. The level of their thread says it, and once somebody outside wrote to them, and
 * until the person does, the level of each such access too, unless the person has taken that off the turn. `Access` and
 * all tools that reach over their own thread ask here.
 */
export class Ceilings extends Context.Service<
  Ceilings,
  {
    /** Over a call; none if only the person has a hand in it. */
    readonly of: (place: MarkedPlace) => Effect.Effect<Ceiling | undefined>;
    /** Over what was begun with a mark. */
    readonly under: (mark: Mark | null) => Effect.Effect<Ceiling | undefined>;
    /** The levels that hold a call: that of its thread first, then those of all others who have a hand in it. */
    readonly levels: (place: MarkedPlace) => Effect.Effect<readonly [Held, ...ReadonlyArray<Held>]>;
    /**
     * The levels that would hold what a call writes to another thread, where that goes further by itself. None while
     * others have a hand in the call: whatever it writes has their limits.
     */
    readonly lowers: (place: MarkedPlace, to: Thread) => Effect.Effect<Lowering | undefined>;
    /** Whether all who stand behind a call stand behind what was begun with a mark too, so that it is theirs to end. */
    readonly hadMade: (place: MarkedPlace, made: Mark | null) => Effect.Effect<boolean>;
    /**
     * The IDs of all who hold a call now: others whose limit counts, and levels of other threads. A yes to it is for
     * these, and for nobody who comes later.
     */
    readonly behind: (place: MarkedPlace) => Effect.Effect<ReadonlyArray<string>>;
    /**
     * The accounts of all whose limits hold a call, where each of them is somebody in a service. None if a program has a
     * hand in it, or what others have reported.
     */
    readonly askers: (place: MarkedPlace) => Effect.Effect<ReadonlyArray<Known>>;
  }
>()("@loft/server/threads/Ceilings") {}
