import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";

import type { HeldCall } from "./heldCall.ts";

/** Calls that run in this process: `LeftCalls` has them here for who only looks. But for `awaited`, they are those that agents went on without. */
export class GoingCalls extends Context.Service<
  GoingCalls,
  {
    readonly of: (id: ThreadId) => ReadonlyArray<HeldCall>;
    readonly find: (id: ThreadId, callId: CallId) => HeldCall | undefined;
    /** Whether a thread has any. */
    readonly hasSome: (id: ThreadId) => boolean;
    /** Whether the agent of a thread that rests has more to say, once one of them has ended. */
    readonly isAwaited: (id: ThreadId) => boolean;
    readonly add: (id: ThreadId, call: HeldCall) => void;
    readonly remove: (id: ThreadId, callId: CallId) => void;
    /** Those that the agent of a thread waits for. */
    readonly awaited: (id: ThreadId) => ReadonlyArray<HeldCall>;
    /** One runs, until `over` is said of it. */
    readonly runs: (id: ThreadId, call: HeldCall) => void;
    readonly over: (id: ThreadId, callId: CallId) => void;
  }
>()("@loft/server/agent/GoingCalls") {}
