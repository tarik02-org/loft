import type { CallId } from "@loft/domain/CallId";
import type { Stored } from "@loft/database/Store";
import type { TokenId } from "@loft/domain/Auth";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";

import type { Mark } from "./Mark.ts";

/** A call of an agent, or its thread as it is now. */
export interface MarkedPlace {
  readonly threadId: ThreadId;
  readonly callId?: CallId | undefined;
}

/** Whose word from outside stands behind what an agent does now, as turns and messages have it. */
export class MarkStore extends Context.Service<
  MarkStore,
  {
    /**
     * That of the turn that a call was made in, or of the last one; and of messages that the agent has or gets, but
     * that no turn shows yet.
     */
    readonly of: (place: MarkedPlace) => Stored<Mark | null>;
    /** That of the turn that goes on, or else of the one that begins with what the agent gets now. */
    readonly next: (id: ThreadId) => Stored<Mark | null>;
    /** The same, and whether that turn goes on: from one look at it, so that the two fit each other. */
    readonly going: (id: ThreadId) => Stored<{ readonly isRunning: boolean; readonly mark: Mark | null }>;
    /**
     * Whether it is the person who wrote to a thread last, of them and the agents of other threads. What nobody asks for,
     * such as an event, counts for neither.
     */
    readonly isPersons: (id: ThreadId) => Stored<boolean>;
    /** What a call got has this behind it, so what follows from it does too. The thread is locked: `takePositions`. */
    readonly join: (place: MarkedPlace, mark: Mark | null) => Stored<void>;
    /**
     * Takes the limit of somebody off the turn that goes on, or puts it back. Answers whether they have a hand in it. The
     * thread is locked: `takePositions`.
     */
    readonly lift: (id: ThreadId, party: TokenId, isLifted: boolean) => Stored<boolean>;
    /** The turn of a call by a name of its own; none if its thread has none. */
    readonly turnOf: (place: MarkedPlace) => Stored<string | undefined>;
  }
>()("@loft/server/history/MarkStore") {}
