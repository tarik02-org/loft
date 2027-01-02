import type { Stored } from "@loft/database/Store";
import type { CallId } from "@loft/domain/CallId";
import { Action } from "@loft/domain/Access";
import { Answer } from "@loft/domain/Request";
import type { Ask, Ending, Request, RequestId, Withdrawn } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

export interface RequestPlace {
  readonly threadId: ThreadId;
  readonly callId: CallId;
  /** Tells apart what one call asks: the same call with the same key gets the same request, also after a restart. */
  readonly key: string;
}

/** What was asked with a card, and the answer. `answeredAt` is in milliseconds since the epoch. */
export const OnCard = Schema.Struct({
  action: Action,
  about: Schema.NullOr(Schema.String),
  answer: Answer,
  answeredAt: Schema.Finite,
});
export type OnCard = typeof OnCard.Type;

/** What is asked and has no answer yet. */
export const OpenLeave = Schema.Struct({
  threadId: ThreadId,
  action: Action,
  about: Schema.NullOr(Schema.String),
  /** In milliseconds since the epoch. */
  createdAt: Schema.Finite,
  /** Whether its agent went on without one. */
  isLeft: Schema.Boolean,
});
export type OpenLeave = typeof OpenLeave.Type;

/** One that was answered after its agent went on. `answeredAt` is in milliseconds since the epoch. */
export interface AnsweredLate {
  readonly request: Request;
  readonly answeredAt: number;
}
/** One that its agent went on without: open, or with a yes that came since. */
export interface LeftRequest extends Omit<AnsweredLate, "answeredAt"> {
  readonly answeredAt: number | null;
  /** The call that has used a yes, or its own where it is good for none any more. */
  readonly usedBy: CallId | null;
  /** The IDs of all who held the call as it was asked: `Ceilings`. */
  readonly behind: ReadonlyArray<string> | null;
  /** `callMark.ts` */
  readonly mark: string | null;
}

/**
 * Those that nobody waits for any more: at a place, of a call and of what a script in it made, or all in settled
 * projects. One that its agent went on without is not a call's any more: it is `Left`, of a thread and its subagents.
 */
export type Unwanted =
  | { readonly _tag: "Place"; readonly place: RequestPlace }
  | { readonly _tag: "Call"; readonly threadId: ThreadId; readonly callId: CallId }
  | { readonly _tag: "Left"; readonly threadId: ThreadId }
  | { readonly _tag: "One"; readonly id: RequestId }
  | { readonly _tag: "Settled" };

/** The table `requests`. Lists leave out what only a later version knows, so that it hides none of the others. */
export class RequestStore extends Context.Service<
  RequestStore,
  {
    readonly get: (id: RequestId) => Stored<Request | undefined>;
    readonly at: (place: RequestPlace) => Stored<Request | undefined>;
    /** Whether the same is asked there. What is only known of it, as by an approver, may be another thing each time. */
    readonly isSame: (place: RequestPlace, ask: Ask) => Stored<boolean>;
    /** Forgets what is asked there if it is not the same. */
    readonly forgetOther: (place: RequestPlace, ask: Ask) => Stored<void>;
    /**
     * Answers whether it was added. One that is there already stays, and gets only a mark if it is open and has none, as
     * one from an earlier version.
     */
    readonly add: (
      place: RequestPlace,
      request: Pick<Request, "ask" | "programs"> & {
        readonly answer: Ending | null;
        readonly mark?: string | undefined;
        readonly behind?: ReadonlyArray<string> | undefined;
        /** After how many milliseconds its agent goes on without an answer. */
        readonly goesOnAfter?: number | undefined;
      },
    ) => Stored<boolean>;
    /** It stays the same one, of another call. Answers whether it was still open. */
    readonly move: (place: RequestPlace, callId: CallId) => Stored<boolean>;
    /** The same for one that is there: what it was held for comes on top. Without it, it waits for as long as it takes. */
    readonly setGoesOnAfter: (place: RequestPlace, after: number | undefined) => Stored<void>;
    /** Has that time stand still for so many milliseconds from now on. Nothing if its agent waits anyway, or not any more. */
    readonly hold: (id: RequestId, lasts: number) => Stored<void>;
    /** That its agent goes on without an answer. Answers whether there was none until then, and it waited for long enough. */
    readonly leave: (place: RequestPlace) => Stored<boolean>;
    /** What a thread went on without, and what of it was answered with a yes since. The oldest first. */
    readonly leftIn: (id: ThreadId) => Stored<ReadonlyArray<LeftRequest>>;
    /** Has a call use a yes that came late. Answers whether it may: another one may have before it. */
    readonly use: (id: RequestId, callId: CallId) => Stored<boolean>;
    /** Answers one that was left in place of the person, to a call that asks the same and hears it at once. */
    readonly answerLeft: (id: RequestId, answer: Answer, callId: CallId) => Stored<boolean>;
    /** Those of which the agent has not heard yet that they were answered. */
    readonly untold: Stored<ReadonlyArray<AnsweredLate>>;
    /** Answers whether it is still to be told: not if a call has used it, or somebody was first. */
    readonly setTold: (id: RequestId) => Stored<boolean>;
    /** The first answer counts: whether it is this one, or one before it that says the same or something else. */
    readonly answer: (id: RequestId, answer: Ending) => Stored<"first" | "same" | "late">;
    /** Writes another ending in the place of the one there is. */
    readonly amend: (id: RequestId, answer: Ending) => Stored<void>;
    /**
     * That questions were taken back is kept, to be shown. What an agent went on without and has its answer stays too, but
     * is told to nobody any more, and is good for no call. All else is as if it had never been asked.
     */
    readonly withdraw: (which: Unwanted, by: Withdrawn["by"]) => Stored<void>;
    /** Those that asked for a credential and were answered, the last ones first. */
    readonly credentialsAsked: Stored<ReadonlyArray<Request>>;
    /** Those that wait for an answer, the oldest first. */
    readonly open: Stored<ReadonlyArray<Request>>;
    /** What of leave is asked in all of the work that a thread is of, the oldest first. */
    readonly openInWork: (id: ThreadId) => Stored<ReadonlyArray<OpenLeave>>;
    /** All of a thread and its subagents, the oldest first. */
    readonly ofThread: (id: ThreadId) => Stored<ReadonlyArray<Request>>;
    /** The last word on each action in all of the work that a thread is of, where that is a no. A program's counts for none. */
    readonly declined: (id: ThreadId) => Stored<ReadonlyArray<OnCard>>;
    /**
     * The last so many that the person themselves has allowed for once in these threads since a time, the oldest first.
     * What they allowed for longer is a rule, and counts as one.
     */
    readonly allowedOnce: (ids: ReadonlyArray<ThreadId>, since: number, most: number) => Stored<ReadonlyArray<OnCard>>;
  }
>()("@loft/server/access/RequestStore") {}
