import { throughOutages } from "@loft/database/statements";
import { makeAtomically } from "@loft/database/Store";
import { CallId } from "@loft/domain/CallId";
import { SCRIPT_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import { factsOf } from "@loft/domain/ToolFacts";
import type { ToolFacts } from "@loft/domain/ToolFacts";
import type * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";

import { History } from "../history/History.ts";
import { outcomeKey } from "../history/ThreadInbox.ts";
import { nameOfLeft } from "../threads/outcomes.ts";
import { Threads } from "../threads/Threads.ts";
import { endingOf, silentText } from "./heldCall.ts";
import type { HeldCall } from "./heldCall.ts";
import type { BenchOptions } from "./LeftCalls.ts";
import { LeftCallStore } from "./LeftCallStore.ts";

/** What it is told of a question and of a long silence does not count for the other: one often comes after the other. */
const toldAs = ({ callId, question }: Tool.Silence): CallId =>
  question === undefined ? callId : CallId.make(`${callId}/question`);

/** What a call came to that the agent went on without. */
export interface CameTo extends Pick<Thread.OutcomeItem, "state" | "text">, ToolFacts {}

/**
 * All that is written down of calls that an agent goes on without, each with what it is told of that. Only who still runs
 * the thread writes any of it: whoever has it now runs the calls too, and tells of them.
 */
export const makeLeftCallWrites = Effect.fn("makeLeftCallWrites")(function* () {
  const store = yield* LeftCallStore;
  const history = yield* History;
  const threads = yield* Threads;
  const atomically = yield* makeAtomically();

  return ({ threadId, guard, completed }: Pick<BenchOptions, "threadId" | "guard" | "completed">) => {
    const guarded = <A, E, R>(write: Effect.Effect<A, E, R>) =>
      throughOutages(atomically(Effect.andThen(guard, write)));
    const isShown = (callId: CallId) => Effect.map(history.callAt(threadId, callId), (at) => at !== undefined);

    return {
      guarded,

      /** That the agent goes on without it, and with that what it is told of a silence. Answers with its number. */
      left: (
        { callId, name: tool, input }: HeldCall,
        silence: Tool.Silence | undefined,
        now: number,
        write = Effect.void,
      ) =>
        guarded(
          Effect.tap(store.add({ threadId, callId, tool, input }), () =>
            silence === undefined
              ? write
              : store.tellSilent({ threadId, callId, silent: toldAs(silence), since: silence.since, now }),
          ),
        ),

      /** Whether it waits for what the person types, for all who see the thread. */
      needsPerson: ({ callId }: HeldCall, needsPerson: boolean) =>
        guarded(store.setNeedsPerson({ threadId, callId, needsPerson })).pipe(
          Effect.catchTag("LeaseLost", () => Effect.void),
        ),

      /** Tells the agent of a silence, if it is time to. Answers whether it is to be woken, and when to look again. */
      silence: (one: HeldCall, n: number, silence: Tool.Silence, now: number) => {
        const { callId, name } = one;
        const { since } = silence;
        const silent = toldAs(silence);
        return guarded(
          Effect.gen(function* () {
            const { nth, next } = yield* store.tellSilent({ threadId, callId, silent, since, now });
            // It is told only where the call is shown.
            if (nth === undefined || !(yield* isShown(callId))) {
              return { isSent: false, next };
            }
            const text = silentText(one, n, silence, { now, nth });
            const isSent = yield* threads.enqueue(threadId, {
              source: "call",
              outcome: { callId, call: nameOfLeft(n), name, state: "silent", text },
              key: `silent:${silent}:${nth}`,
            });
            return { isSent, next };
          }),
        ).pipe(
          Effect.catchTag(["LeaseLost", "NotFound", "Rejected"], () =>
            Effect.succeed({ isSent: false, next: undefined }),
          ),
        );
      },

      /**
       * What it came to, and sends it to the agent if that is to hear of it now. Once, whatever happens between. Answers
       * whether the agent is to be woken.
       */
      outcome: (one: HeldCall, n: number, { state, text, ...facts }: CameTo, isQuiet: boolean) => {
        const { callId, name } = one;
        const ending = endingOf(one);
        return guarded(
          Effect.gen(function* () {
            const { attachments, cards, images, calls } = yield* completed({
              _tag: "ToolResult",
              callId,
              name,
              text: "",
              isError: false,
              // Its agent hears of it only with the next message of a person.
              ...(ending?._tag === "Later" ? { stopped: true as const } : {}),
              left: "goesOn",
            });
            // A quiet end sends no outcome now. Leave pending emits for the waker instead.
            const handed = isQuiet
              ? []
              : (yield* threads.untoldOf(threadId, callId)).filter((said) => !text.includes(said));
            const outcome: Omit<Thread.OutcomeItem, "_tag"> = {
              callId,
              call: nameOfLeft(n),
              name,
              state,
              text: [...handed, text].join("\n"),
              ...factsOf(facts),
              ...(attachments === undefined ? {} : { attachments }),
              ...(cards === undefined ? {} : { cards }),
              ...(images === undefined ? {} : { images }),
              ...(calls === undefined ? {} : { calls }),
            };
            const isFirst = yield* store.end({
              threadId,
              callId,
              outcome: { _tag: "Outcome", ...outcome },
              endedBy: ending?._tag === "ByAgent" ? ending.callId : null,
            });
            if (isFirst && isQuiet && name === SCRIPT_TOOL && (yield* isShown(callId))) {
              yield* history.note(threadId, { _tag: "Outcome", ...outcome });
            }
            const isAwaited = !isQuiet && (ending === undefined || ending._tag === "Now");
            return isFirst && isAwaited && (yield* isShown(callId))
              ? yield* threads.enqueue(threadId, { source: "call", outcome, key: outcomeKey(callId) })
              : false;
          }),
        ).pipe(Effect.catchTag(["LeaseLost", "NotFound", "Rejected"], () => Effect.succeed(false)));
      },
    };
  };
});
export type LeftCallWrites = ReturnType<Effect.Success<ReturnType<typeof makeLeftCallWrites>>>;
