import type { CallId } from "@loft/domain/CallId";
import type { Answer } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import type { McpAsk, McpLiveAsk } from "@loft/mcp/McpConnection";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import { Requests } from "../access/Requests.ts";

/** What servers of 2025 ask a person in the middle of calls, for as long as one of these waits. */
export const makeLiveQuestions = Effect.fn("makeLiveQuestions")(function* (threadId: ThreadId) {
  const requests = yield* Requests;

  /** Calls that a server may ask something in the middle of, each with its end. */
  const running = new Map<CallId, Deferred.Deferred<void>>();
  let questions = 0;
  /** Such questions that wait, by their key: the call that asks, and those that could. */
  const unanswered = new Map<string, { readonly callId: CallId; readonly others: ReadonlyArray<CallId> }>();
  /** Before a call ends, and what it still asks is withdrawn, another one asks what is not known to be its own. */
  const handOn = Effect.fnUntraced(function* (callId: CallId) {
    for (const [key, question] of unanswered) {
      let { callId: from, others } = question;
      if (from !== callId) {
        continue;
      }
      do {
        // With no other one it goes back to the call that ends, which then takes it back.
        const next = others.find((one) => running.has(one)) ?? callId;
        if (next === from || !(yield* requests.handOn({ threadId, callId: from, key }, next))) {
          break;
        }
        from = next;
        others = others.filter((one) => one !== next);
        // From here on the next one hands it on itself. It may have ended before, with nothing to hand on yet.
        unanswered.set(key, { callId: from, others });
      } while (from !== callId && !running.has(from));
    }
  });

  /**
   * Asks what a server of 2025 wants to know while a call waits. It does not say which call it asks for, so if the one
   * that asked in its place ends first, another one asks.
   */
  const askFor = Effect.fnUntraced(function* (
    ask: McpAsk,
    key: string,
    callIds: ReadonlyArray<CallId>,
  ): Effect.fn.Return<Answer> {
    const callId = callIds.find((one) => running.has(one));
    const end = callId === undefined ? undefined : running.get(callId);
    if (callId === undefined || end === undefined) {
      return { _tag: "Declined" };
    }
    const place = { threadId, callId, key };
    const others = callIds.filter((other) => other !== callId);
    unanswered.set(key, { callId, others });
    const answer =
      (yield* Effect.raceFirst(requests.ask({ ...place, ask }), Effect.as(Deferred.await(end), null))) ??
      // The person may have answered just as the call ended, or the one after it.
      (yield* requests.answered({ ...place, callId: unanswered.get(key)?.callId ?? callId }));
    return answer ?? (yield* askFor(ask, key, others));
  });

  return {
    ask: ({ ask, callIds }: McpLiveAsk) =>
      Effect.suspend(() => {
        questions += 1;
        const question = `mcp-live:${questions}`;
        return Effect.ensuring(
          askFor(ask, question, callIds),
          Effect.sync(() => unanswered.delete(question)),
        );
      }),
    /** A call goes on until the scope closes, and may be what a server asks for. */
    during: Effect.fnUntraced(function* (callId: CallId) {
      const end = yield* Deferred.make<void>();
      yield* Effect.acquireRelease(
        Effect.sync(() => running.set(callId, end)),
        () =>
          Effect.suspend(() => {
            running.delete(callId);
            return Effect.andThen(
              // BOUNDARY: Even if handing on a question crashes, release waiters so another call can ask it again.
              Effect.ignoreCause(handOn(callId), { log: "Warn", message: "A question is asked anew" }),
              Deferred.succeed(end, undefined),
            );
          }),
      );
    }),
  };
});
