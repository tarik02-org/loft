import type { CallId } from "@loft/domain/CallId";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { Answer, Ask, Ending, QuestionsAsk, Request, RequestId, Risk } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";

import type { OnCard, OpenLeave, RequestPlace } from "./RequestStore.ts";

/** What is said of what neither a program nor a chat may answer. */
export const ONLY_SIGNED_IN = "Only a person can answer this, signed in to Loft.";

export interface NewRequest<Asked extends Ask = Ask> extends RequestPlace {
  readonly ask: Asked;
}

/** Who may answer before the person is asked: with an answer nobody ever sees it open, and else with why it is asked. */
export type Before = Effect.Effect<
  | { readonly _tag: "Answered"; readonly answer: Answer }
  | { readonly _tag: "Unsure"; readonly unsure?: string; readonly risk?: Risk }
  | undefined
>;

/** What is asked for leave, by the call that would do it. */
export interface LeaveRequest extends NewRequest<Extract<Ask, { readonly _tag: "Approval" }>> {
  /** What tells that call from others: `callMark.ts`. */
  readonly mark: string;
}

/** What became of the same that the agent had asked before, and went on without. */
export type Again =
  /** It still waits. */
  | { readonly _tag: "Open"; readonly request: Request }
  /** The person has said yes since, and this call has used that up. */
  | { readonly _tag: "Allowed"; readonly answer: Extract<Answer, { readonly _tag: "Approved" }> };

/** What agents' calls ask of the person. */
export class Requests extends Context.Service<
  Requests,
  {
    /**
     * Asks, and waits for the answer however long it takes. A call that asks must be `resumable`: after a restart it
     * runs again, asks the same, and goes on waiting or gets the answer there is. Interrupted for good, it withdraws.
     * `before` runs only where the same was not asked yet.
     */
    readonly ask: (request: NewRequest<Exclude<Ask, QuestionsAsk>>, before?: Before) => Effect.Effect<Answer>;
    /**
     * The same for leave that the agent goes on without: after so long, counted from when it was asked, by what the
     * approver said of its risk. It is as long as it takes where that says nothing, and is asked again as settings change.
     * The answer is `Left` then, and the request stays open: `again`.
     */
    readonly askForLeave: (
      request: LeaveRequest,
      how: {
        readonly before?: Before | undefined;
        readonly patience: (risk: Risk) => Effect.Effect<Duration.Duration | undefined>;
      },
    ) => Effect.Effect<Answer | { readonly _tag: "Left"; readonly request: Request }>;
    /**
     * Looks whether the agent of a thread had asked the very same with the same call, and went on without an answer. A yes since then is
     * good for this one call, and for a while. What others had no hand in is nothing for a call that they have one in.
     */
    readonly again: (request: Omit<LeaveRequest, "key">) => Effect.Effect<Again | undefined>;
    /** Answers such a one in the person's place, to the call that asks it again. Not if they were first. */
    readonly answerAgain: (id: RequestId, answer: Answer, callId: CallId) => Effect.Effect<boolean>;
    /** What of leave is asked in all of the work that a thread is of. */
    readonly openInWork: (id: Thread.ThreadId) => Effect.Effect<ReadonlyArray<OpenLeave>>;
    /** Takes back what a thread and its subagents went on without, as nobody is there to hear an answer. */
    readonly dropLeft: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** The same for one that its thread does not show any more; a yes to it is good for nothing then. */
    readonly forgetLeft: (
      id: Thread.ThreadId,
      isShown: (callId: CallId) => Effect.Effect<boolean>,
    ) => Effect.Effect<void>;
    /**
     * The same for an agent's own questions, which may be over without an answer: at the time that they have, or as
     * somebody took them back. That and an answer are written into one place, so whichever comes first counts for both
     * sides. They stay there to be shown, also when the call that asks them is interrupted for good.
     */
    readonly askQuestions: (request: NewRequest<QuestionsAsk>) => Effect.Effect<Ending>;
    /**
     * Has another call of the thread ask in the place of this one, which ends. It stays the same request, as a person
     * may be answering it. Answers whether it still waited.
     */
    readonly handOn: (place: RequestPlace, callId: CallId) => Effect.Effect<boolean>;
    /** What was answered already, without asking. */
    readonly answered: (place: RequestPlace) => Effect.Effect<Answer | null>;
    /** Has all that wait look whether they were answered, as another server may have taken that. */
    readonly look: Effect.Effect<void>;
    readonly get: (id: RequestId) => Effect.Effect<Request, NotFound>;
    /** Those that asked for a credential and were answered, the last ones first. */
    readonly credentialsAsked: Effect.Effect<ReadonlyArray<Request>>;
    /** Those that wait for an answer, the oldest first. */
    readonly open: Effect.Effect<ReadonlyArray<Request>>;
    /** All of a thread and its subagents, also those that were answered, the oldest first. */
    readonly ofThread: (id: Thread.ThreadId) => Effect.Effect<ReadonlyArray<Request>>;
    /**
     * What was last declined in all of the work that a thread is of, by the person or by an approver, the oldest first:
     * nothing that was allowed after that. What a program declined in their place is not among it.
     */
    readonly declined: (id: Thread.ThreadId) => Effect.Effect<ReadonlyArray<OnCard>>;
    /** What the person themselves has allowed for once in these threads since a time: the last so many, the oldest first. */
    readonly allowedOnce: (
      ids: ReadonlyArray<Thread.ThreadId>,
      since: number,
      most: number,
    ) => Effect.Effect<ReadonlyArray<OnCard>>;
    /**
     * The first answer counts, and it must fit what was asked. What it says for longer is written with it. It may be a
     * part of a transaction: who waits is told once that is over.
     */
    readonly answer: (id: RequestId, answer: Answer) => Effect.Effect<void, NotFound | Rejected>;
    /**
     * Writes what came of a change that was proposed, which `answer` takes from nobody, and that it was undone. Whoever
     * asks for it has made sure that the person is signed in, and does it together with the change.
     */
    readonly conclude: (
      id: RequestId,
      ending: Extract<Answer, { readonly _tag: "Changed" | "Outdated" }>,
    ) => Effect.Effect<void, NotFound | Rejected>;
    /** The person is there, so the time stands still for a while after which its agent goes on. */
    readonly hold: (id: RequestId) => Effect.Effect<void>;
    /** Takes back what no agent waits for in settled projects. */
    readonly settle: Effect.Effect<void>;
    /** Withdraws what a call still asks, with those a script made, as nobody waits for the answer. */
    readonly callEnded: (threadId: Thread.ThreadId, callId: CallId) => Effect.Effect<void>;
  }
>()("@loft/server/access/Requests") {}
