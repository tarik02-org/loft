import * as Tool from "@loft/engine/Tool";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import { beginLeaving, keepAs, leftLongText, leftSilentText, leftText, mayLeave } from "./heldCall.ts";
import type { HeldCall } from "./heldCall.ts";
import type { LeftCallWrites } from "./leftCallWrites.ts";
import type { RunningCalls } from "./runningCalls.ts";
import type { ToldCalls } from "./toldCalls.ts";

interface LeavingOptions {
  readonly scope: Scope.Scope;
  readonly calls: RunningCalls;
  readonly told: ToldCalls;
  readonly writes: Pick<LeftCallWrites, "left">;
  readonly changed: () => void;
}

/** Why an agent goes on without a call. */
export type Leaving =
  /** A message waits for it. */
  | { readonly _tag: "Message" }
  /** It said so as it made the call, or a script did. */
  | { readonly _tag: "Asked"; readonly write?: Effect.Effect<void> }
  /** It has waited for long enough. */
  | { readonly _tag: "Long" }
  | { readonly _tag: "Silent"; readonly silence: Tool.Silence };

/** Has the agent go on without a call. */
export const makeLeavingCalls = ({ scope, calls, told, writes, changed }: LeavingOptions) => {
  const leave = Effect.fnUntraced(function* (one: HeldCall, why: Leaving) {
    if (one.state._tag !== "Awaited" || !mayLeave(one)) {
      return;
    }
    beginLeaving(one);
    calls.goesOn(one);
    const now = yield* Clock.currentTimeMillis;
    yield* writes
      .left(one, why._tag === "Silent" ? why.silence : undefined, now, why._tag === "Asked" ? why.write : undefined)
      .pipe(
        Effect.matchEffect({
          onSuccess: Effect.fnUntraced(function* (n) {
            keepAs(one, n);
            told.goesOn(one.callId, n);
            yield* Deferred.succeed(one.kept, n);
            yield* Deferred.succeed(
              one.answer,
              why._tag === "Silent"
                ? leftSilentText(one, n, why.silence, now)
                : why._tag === "Long"
                  ? leftLongText(one, n, now)
                  : leftText(n, { waits: one.waits, isInBackground: why._tag === "Asked" }),
            );
            changed();
          }),
          onFailure: Effect.fnUntraced(function* () {
            yield* Deferred.succeed(one.kept, undefined);
            yield* Deferred.fail(one.answer, Tool.failed(Tool.TAKEN_OVER));
          }),
        }),
      );
  });
  return {
    leave,
    /** Whoever sent the message may be gone before it is written. */
    leaveOne: (one: HeldCall, why: Leaving) =>
      Effect.asVoid(Effect.forkIn(leave(one, why), scope, { startImmediately: true })),
  };
};
