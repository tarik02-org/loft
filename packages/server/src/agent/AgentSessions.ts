import type { BranchId } from "@loft/domain/Thread";
import type { NotFound } from "@loft/domain/error";
import type { ProjectId } from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import type { Engine, EngineFailed, EngineSession, LeaseLost, SessionLost, Work } from "@loft/engine/Engine";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Semaphore from "effect/Semaphore";

import type { Part } from "../context/part.ts";
import type { EngineMissing, EngineSessions, Untold } from "../engines/EngineSessions.ts";
import type { CalledSkills } from "./calledSkills.ts";
import type { KeptLease } from "./keptLeases.ts";
import type { Bench } from "./LeftCalls.ts";
import type { ThreadContext } from "./threadContext.ts";
import type { ToldEquipment } from "./threadEquipment.ts";

/** What ran the agent was turned off meanwhile. */
export class EngineGone extends Schema.TaggedError<EngineGone>()("EngineGone", {}) {}

/** Another session of the thread was opened, and this one is told nothing any more. */
export class SessionReplaced extends Schema.TaggedError<SessionReplaced>()("SessionReplaced", {}) {}

/** A person stopped the agent while the conversation was still being handed over to it. */
export class HandoverStopped extends Schema.TaggedError<HandoverStopped>()("HandoverStopped", {}) {}

/** A call goes on that another process could not take up. */
export class CannotClose extends Schema.TaggedError<CannotClose>()("CannotClose", {}) {}

export class CannotPause extends Schema.TaggedError<CannotPause>()("CannotPause", {}) {}

/** Why nobody has to wait for a session any more. */
type Over = EngineGone | LeaseLost | SessionReplaced;

/** What there is for the next message, and what the agent is told of it. */
interface Equipped {
  readonly equipment: ToldEquipment;
  /** What there is to know of Loft's own tools that are in no request. */
  readonly unlisted: string;
  /** What plugins say in the instructions. */
  readonly contributed: ReadonlyArray<Part>;
  /** Custom instructions frozen for this session's initial prompt, once instructed. */
  readonly instructions?: ReadonlyArray<Part>;
  /** What came and went since the last message. */
  readonly news: Effect.Effect<string | undefined>;
}

export type KeptCall = Extract<Work, { readonly _tag: "ModelCall" }>;

/** A session of an engine that a thread's agent is in. */
export interface AgentSession extends Omit<EngineSession, "settled" | "stop"> {
  readonly engine: Engine;
  /** The program that somebody signed in to which has it, if Loft has it not. */
  readonly harness: string | null;
  readonly lease: KeptLease;
  readonly over: Effect.Effect<never, Over>;
  readonly settled: Effect.Effect<void, EngineFailed | Over>;
  readonly stop: Effect.Effect<void, EngineFailed | Over>;
  /** The branch of the thread that it is on. */
  readonly branchId: BranchId;
  /** Where its thread was as it was opened: its tools work there. */
  readonly projectId: ProjectId;
  readonly setHasEnvironments: (has: boolean) => void;
  readonly choose: (choice: Parameters<EngineSessions["Service"]["choose"]>[1]) => Effect.Effect<void, LeaseLost>;
  readonly missed: Effect.Effect<Untold | undefined>;
  readonly untold: Effect.Effect<Untold | undefined>;
  readonly context: ThreadContext;
  readonly calls: Bench;
  /** What the agent is told of the skills that a message calls. */
  readonly called: (message: Thread.MessageItem) => Effect.Effect<CalledSkills | undefined>;
  /** Goes on once with what an earlier process left, if the engine does not. */
  readonly recovery: Effect.Effect<void, EngineFailed | LeaseLost>;
  /** Loft waits for those calls then, and not the engine: so a message is heard before the engine has it. */
  readonly hurry: Effect.Effect<void>;
  readonly equip: Effect.Effect<Equipped>;
  /**
   * Has the conversation summed up for a message that waits, which is shown. If a person stops that, all that waits goes
   * with the next message.
   */
  readonly sumUpFirst: Effect.Effect<void, EngineFailed>;
  /** The last request to its model of which it is known until when the provider keeps it. */
  readonly lastCall: () => KeptCall | undefined;
  /** The messages that the engine had and gave back, until they are handed over again. */
  readonly givenBack: Set<string>;
  /** Held by who hands messages over to it, or prepares it. */
  readonly delivering: Semaphore.Semaphore;
}

/** The sessions of engines that threads' agents are in, one at a time for each thread, and all that these have open. */
export class AgentSessions extends Context.Service<
  AgentSessions,
  {
    readonly lease: (id: Thread.ThreadId) => Effect.Effect<KeptLease, LeaseLost, Scope.Scope>;
    /**
     * The one to work with, for as long as the scope is open. It is opened if need be, and stays open a while after. One
     * that is open is gone on with, unless something else was chosen since: then it comes to its end.
     */
    readonly get: (
      id: Thread.ThreadId,
    ) => Effect.Effect<
      AgentSession,
      EngineFailed | EngineMissing | HandoverStopped | NotFound | Over | SessionLost,
      Scope.Scope
    >;
    /** The one that is open, if any is, which stays so for as long as the scope does. */
    readonly held: (id: Thread.ThreadId) => Effect.Effect<AgentSession | undefined, never, Scope.Scope>;
    /** The next one is opened anew. */
    readonly drop: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** Stops the agent alone, or the handing over to it. Answers whether there was anybody to be told. */
    readonly stop: (id: Thread.ThreadId) => Effect.Effect<boolean>;
    /** A counter shared by runs and compactions for as long as any of them watches. */
    readonly stops: (id: Thread.ThreadId) => Effect.Effect<() => number, never, Scope.Scope>;
    /**
     * Has no session begin a further step, and gives each thread away as soon as nothing is lost by that. Answers once
     * that is so of all.
     */
    readonly pause: Effect.Effect<void>;
    /**
     * Gives threads away with the calls that go on beside their agents, if these are at rest: another server takes both up.
     * It leaves those with a call that has to end here.
     */
    readonly giveCalls: Effect.Effect<void>;
    /**
     * Does something while no session of these threads is open and none of their calls goes on, and while nobody opens one
     * or takes one up: whoever wants to waits, and goes on by what is so then. Nothing is done if a call has to end here,
     * or if another server has one of them.
     */
    readonly whileClosed: <A, E, R>(
      ids: ReadonlyArray<Thread.ThreadId>,
      change: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | CannotClose | CannotPause | LeaseLost, R>;
    /** Whether another server has the thread. */
    readonly isElsewhere: (id: Thread.ThreadId) => Effect.Effect<boolean>;
    /** Waits until no other server has the thread, or for some seconds: it may be done there what was to be done. */
    readonly free: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** Goes on with calls that a process before this one left, without a session, until all have ended. */
    readonly takeUp: (id: Thread.ThreadId) => Effect.Effect<void, LeaseLost | NotFound>;
  }
>()("@loft/server/agent/AgentSessions") {}
