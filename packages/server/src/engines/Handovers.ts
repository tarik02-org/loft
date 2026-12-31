import type { EngineId, UsageByModel } from "@loft/domain/Engine";
import type { HandoverFrom, HandoverPreview, HandoverReason, HandoverWay } from "@loft/domain/Handover";
import type * as Thread from "@loft/domain/Thread";
import type { BranchId } from "@loft/domain/Thread";
import type { Beginning, Conversation, HandoverStrategy } from "@loft/plugin/server/Handover";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** A conversation that goes on where nobody knows it, or not all of it. */
export interface Need {
  readonly engine: { readonly id: EngineId; readonly name: string };
  /** The program that somebody signed in to where it goes on, if it does so in one. */
  readonly harness: string | null;
  readonly branchId: BranchId;
  readonly because: HandoverReason;
  /** Nothing if its session is forgotten. */
  readonly from: HandoverFrom | undefined;
}

export interface Made {
  readonly beginning: Beginning;
  readonly way: HandoverWay;
  /** The name of the one that was to be and did not work. */
  readonly instead: string | undefined;
  readonly why: string | undefined;
  /** What models took, also for what did not work. */
  readonly used: UsageByModel;
  /** The position of the last thing that it knows of. */
  readonly upTo: number;
}

/** Tells that something is made that takes a while, and once more when it is over. */
export type Showing = (handover: Thread.Live["handover"]) => Effect.Effect<void>;

export type Handed = Pick<Thread.Thread, "id" | "projectId" | "title" | "model">;

/** The ways to hand a conversation over, and which one is taken: `docs/internals/context.md`. */
export class Handovers extends Context.Service<
  Handovers,
  {
    readonly register: (
      id: string,
      strategy: HandoverStrategy<Conversation>,
    ) => Effect.Effect<void, never, Scope.Scope>;
    readonly ways: Effect.Effect<ReadonlyArray<HandoverWay>>;
    /** What it would take in each way that there is; `null` if there is hardly anything to hand over. */
    readonly preview: (thread: Handed, need: Need) => Effect.Effect<HandoverPreview | null>;
    /** Nothing if there is nothing to tell. */
    readonly make: (thread: Handed, need: Need, showing: Showing) => Effect.Effect<Made | undefined>;
  }
>()("@loft/server/engines/Handovers") {}
