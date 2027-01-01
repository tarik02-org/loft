import type { Found, Match, SearchFor } from "@loft/domain/Search";
import type { ThreadId } from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Telling } from "../history/told.ts";
import type { NotesOfCalls } from "./CallNotes.ts";

/** What somebody with limits finds: what is in these projects, by what they are told of it. */
interface Limits {
  readonly within: ReadonlyArray<ProjectId>;
  readonly tell: Telling;
}

/** Who looks, when it is an agent. */
export interface Seeker {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly zoneId: ZoneId;
  readonly family?: { readonly projects: ReadonlySet<ProjectId>; readonly tell: Telling } | undefined;
  /** They hold for all but its own thread. */
  readonly limits?: Limits | undefined;
}

/** A program outside, which finds what is in these projects, and is told of no other by its name either. */
export interface SeekerOutside {
  readonly limits: Limits;
}

/** Finds what was said and done in threads. */
export class Search extends Context.Service<
  Search,
  {
    /**
     * What is said once is found once, also when forks of its thread show it: in the agent's own thread if that shows
     * it, or else in the one where it was said, or in the fork that somebody used last. An agent finds what
     * `read_mention` would let it read: its own project and its zone.
     */
    readonly find: (wanted: SearchFor, seeker?: Seeker | SeekerOutside) => Effect.Effect<Found>;
    /** All places where a phrase is in what a thread shows, outputs and thoughts too, in their order. */
    readonly inThread: (
      id: ThreadId,
      phrase: string,
      options?: {
        /** For whoever has limits. The thread is read anew each time then, as those may be others by now. */
        readonly tell?: Telling;
        /** What stands at its calls as well. */
        readonly notes?: NotesOfCalls;
      },
    ) => Effect.Effect<ReadonlyArray<Match>>;
  }
>()("@loft/server/search/Search") {}
