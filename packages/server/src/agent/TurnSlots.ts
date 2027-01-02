import type { Rejected } from "@loft/domain/error";
import type { ModelId } from "@loft/domain/Model";
import type { ThreadId } from "@loft/domain/Thread";
import type { LeaseLost } from "@loft/engine/Engine";
import type { TurnFor, TurnLine } from "@loft/domain/TurnSlot";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { KeptLease } from "./keptLeases.ts";

/** What came of waiting for a slot: for which model it is by then, or that somebody ended the wait. */
export type Taken = { readonly _tag: "Slot"; readonly model: ModelId } | { readonly _tag: "Left" };

/** Who may be at work at a provider now, and who waits: `docs/internals/models.md`. */
export class TurnSlots extends Context.Service<
  TurnSlots,
  {
    /** Waits for a slot, and has it until the scope closes. Runs of the same thread share one. */
    readonly take: (
      id: ThreadId,
      turn: { readonly model: ModelId; readonly turnFor: Exclude<TurnFor, "back"> },
      lease: Pick<KeptLease, "guarded">,
    ) => Effect.Effect<Taken, LeaseLost, Scope.Scope>;
    /**
     * Around a call that an agent waits for. If that takes long, others get its slot. It has one again before the agent
     * hears what the call came to.
     */
    readonly during: (id: ThreadId) => <A, E, R>(call: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Why one waits, and behind which others; nothing if it does not, or is about to begin. */
    readonly lineOf: (id: ThreadId) => Effect.Effect<TurnLine | null>;
    /** Has one begin that waits, however many are at work. */
    readonly startNow: (id: ThreadId) => Effect.Effect<void, Rejected>;
    /** Takes one out of the line. Answers whether it waited to begin, and not in the middle of a turn. */
    readonly leave: (id: ThreadId) => Effect.Effect<boolean>;
  }
>()("@loft/server/agent/TurnSlots") {}
