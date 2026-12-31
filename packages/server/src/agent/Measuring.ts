import type * as Thread from "@loft/domain/Thread";
import type { Work } from "@loft/engine/Engine";
import type { Tool } from "@loft/engine/Tool";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Tracer from "effect/Tracer";

/** What an agent does belongs to a run, in logs and traces. */
export interface Run {
  readonly span: Tracer.AnySpan;
  /** What logs say of it. */
  readonly names: Readonly<Record<string, string>>;
}

/** Traces and metrics of what agents do, whichever engine they run on. Nothing of them has any contents. */
export class Measuring extends Context.Service<
  Measuring,
  {
    /** Has what a thread's agent does belong to this run while it lasts, or until there is a later one. */
    readonly during: <A, E, R>(id: Thread.ThreadId, run: Run, work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** What an engine measured itself, once it is over. */
    readonly measured: (id: Thread.ThreadId, work: Work) => Effect.Effect<void>;
    /** The tool with a span and a count for each call, and with logs that name the run it belongs to. */
    readonly watched: (id: Thread.ThreadId, tool: Tool) => Tool;
  }
>()("@loft/server/agent/Measuring") {}
