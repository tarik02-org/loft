import type * as Thread from "@loft/domain/Thread";
import type { EngineLive } from "@loft/engine/Engine";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Of an agent that does nothing now. */
export const NOTHING_LIVE: Thread.Live = { partial: null, tools: [] };

/** What a session tells: since when it is summed up or starts, nobody has to say. */
export type ToldLive = Omit<Thread.Live, "startingSince" | "summingUpSince"> &
  Pick<EngineLive, "isStarting" | "isSummingUp">;

/** What agents do just now, for who has their threads open. */
export class LiveThreads extends Context.Service<
  LiveThreads,
  {
    /** Shows it again, as something of the calls that the agent went on without is new. */
    readonly show: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** Has its session tell of something new. */
    readonly told: (id: Thread.ThreadId, live: ToldLive) => Effect.Effect<void>;
    readonly waitToRetry: (id: Thread.ThreadId, delay: number) => Effect.Effect<void>;
    readonly retryNow: (id: Thread.ThreadId, wait: string) => Effect.Effect<void>;
    /** Its agent begins to work, or rests. */
    readonly works: (id: Thread.ThreadId, isAtWork: boolean) => Effect.Effect<void>;
    /**
     * Shows that the conversation is summed up for as long as this takes, whatever its session tells: a message waits for
     * it, or somebody has only asked for it. Nobody waits for the latter while the agent works.
     */
    readonly summingUp: (
      id: Thread.ThreadId,
      why: "message" | "asked",
    ) => <A, E, R>(summary: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Its session is closed. */
    readonly forget: (id: Thread.ThreadId) => void;
  }
>()("@loft/server/agent/LiveThreads") {}
