import type * as Tool from "@loft/engine/Tool";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";

import { endingOf, isMeant } from "./heldCall.ts";
import type { HeldCall } from "./heldCall.ts";
import type { Leaving } from "./leavingCalls.ts";
import type { LeftCallWrites } from "./leftCallWrites.ts";

interface TellingOptions {
  /** Where what it has begun to tell goes on. */
  readonly scope: Scope.Scope;
  readonly writes: Pick<LeftCallWrites, "silence">;
  /** Has the agent go on without the call, and tells it of the silence in the place of a result. */
  readonly leave: (one: HeldCall, why: Leaving) => Effect.Effect<void>;
  readonly wake: Effect.Effect<void>;
}

/** Has the agent know that a call is silent, for as long as it is. It never ends by itself. */
export const makeSilenceTelling = ({ scope, writes, leave, wake }: TellingOptions) => {
  /** Answers when to look again, if there may be more to tell. */
  const tellOnce = Effect.fnUntraced(function* (one: HeldCall, silence: Tool.Silence) {
    if (one.state._tag === "Awaited") {
      yield* leave(one, { _tag: "Silent", silence });
    }
    const n = yield* Deferred.await(one.kept);
    if (n === undefined || endingOf(one) !== undefined || isMeant(one, silence)) {
      return undefined;
    }
    const { isSent, next } = yield* writes.silence(one, n, silence, yield* Clock.currentTimeMillis);
    yield* isSent ? wake : Effect.void;
    return next;
  });
  return Effect.fnUntraced(function* (one: HeldCall, silence: Tool.Silence) {
    let next: number | undefined = 0;
    while (next !== undefined) {
      yield* Effect.sleep(Math.max(0, next - (yield* Clock.currentTimeMillis)));
      // What it has begun to tell is told, though the call prints or ends meanwhile. No failure of it is one of the call.
      const telling = yield* Effect.forkIn(tellOnce(one, silence), scope, { startImmediately: true });
      const done = yield* Fiber.await(telling);
      next = Exit.isSuccess(done) ? done.value : undefined;
    }
    return yield* Effect.never;
  });
};
