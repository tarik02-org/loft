import type { EngineSessionId } from "@loft/domain/Engine";
import type { ModelId, Effort, Speed } from "@loft/domain/Model";
import type { Setup } from "@loft/domain/Profile";
import type * as Thread from "@loft/domain/Thread";
import type { LeaseLost, OpenOptions } from "@loft/engine/Engine";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Need, Showing } from "./Handovers.ts";
import type { RunningEngine } from "./Engines.ts";

/** Nothing can run the thread's agent now. A person can choose something else, or turn it on. */
export class EngineMissing extends Schema.TaggedError<EngineMissing>()("EngineMissing", { text: Schema.String }) {
  override get message(): string {
    return this.text;
  }
}

/** The session that a thread's next message goes to, and how it is opened. */
export interface SessionPlan extends RunningEngine {
  readonly sessionId: EngineSessionId;
  readonly from: OpenOptions["from"];
  /** The session that a native fork took up, so it keeps that session's initial prompt instructions. */
  readonly forkedFrom?: EngineSessionId;
  /** The program that somebody signed in to which has it, if Loft has it not. */
  readonly harness: string | null;
  /** Whether nobody ran the thread's agent before it, and it began with nothing. */
  readonly isFirst: boolean;
}

export interface Untold {
  readonly text: string;
  /** To be done once the engine has it. A stop before that has it told twice, which does no harm. */
  readonly told: Effect.Effect<void>;
}

/** Which session of which engine goes on with a thread: `docs/internals/harnesses.md`, "Sessions". */
export class EngineSessions extends Context.Service<
  EngineSessions,
  {
    /** The same one for as long as nobody else says anything in the thread, and nothing else is chosen. */
    readonly plan: (
      thread: Pick<Thread.Thread, "id" | "model" | "engine" | "projectId" | "title">,
      showing: Showing,
      guard: Effect.Effect<void, LeaseLost>,
    ) => Effect.Effect<SessionPlan, EngineMissing | LeaseLost>;
    /** What has to be handed over before the thread's next message, if anything has: it says who gets it. */
    readonly need: (
      thread: Pick<Thread.Thread, "id" | "model" | "engine" | "projectId">,
    ) => Effect.Effect<Need | undefined>;
    /** What a session that goes on again has missed and was not told yet, as its agent reads it. */
    readonly missed: (sessionId: EngineSessionId) => Effect.Effect<Untold | undefined>;
    /** The engine does not know what the plan refers to any more, so the next plan has another one. */
    readonly lost: (plan: SessionPlan) => Effect.Effect<void>;
    /** Says in the thread what was changed since the last message. */
    readonly choose: (
      sessionId: EngineSessionId,
      choice: {
        readonly model: ModelId;
        readonly effort: Effort | null;
        readonly speed?: Speed;
        readonly setup: Setup | null;
      },
      guard: Effect.Effect<void, LeaseLost>,
    ) => Effect.Effect<void, LeaseLost>;
    /** What plugins put into the thread that the session was not told of, as its agent reads it; nothing without any. */
    readonly untold: (sessionId: EngineSessionId) => Effect.Effect<Untold | undefined>;
    /** Says until when the provider keeps what the session asked it last, in milliseconds since the epoch. */
    readonly cached: (sessionId: EngineSessionId, until: number) => Effect.Effect<void>;
    /** It has lost messages, and what was told with them: so the last of that is told again. */
    readonly tellAgain: (sessionId: EngineSessionId) => Effect.Effect<void>;
    /** Has engines forget the sessions of threads that are gone or were cleaned up, those of them that run now. */
    readonly forgetGone: Effect.Effect<void>;
  }
>()("@loft/server/engines/EngineSessions") {}
