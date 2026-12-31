import type { CallId } from "@loft/domain/CallId";
import type { EngineLive, OpenOptions } from "@loft/engine/Engine";
import { answerOf, BROKE, CallNeedsEnd } from "@loft/engine/Tool";
import type { Answered, Tool } from "@loft/engine/Tool";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";

import type { Call } from "./ToolServer.ts";

interface CallsOptions extends Pick<OpenOptions, "tools" | "toolsets"> {
  /** There is something new to be shown. */
  readonly show: () => void;
  /** Whether the session closes, and what a call has asked goes on with the next one. */
  readonly isOver: () => boolean;
  /** Whether the program is not to go on, which it would once it had the last answer of a step. */
  readonly isPaused: () => boolean;
  /** Whether it has come to rest for that: it may be closing already, so nothing begins any more. */
  readonly isAtRest: () => boolean;
  /** Something is different for who waits for the pause. */
  readonly changed: () => void;
}

/** The last answer of a step, which the program was not given. */
interface HeldAnswer extends Answered {
  readonly callId: CallId;
  readonly name: string;
}

/** How far a call has come. */
type Phase =
  /** Loft has not kept yet that the agent makes it. */
  | { readonly _tag: "Waiting" }
  /** `depth`: in how much of it that nobody could go on with. */
  | { readonly _tag: "Running"; readonly name: string; readonly depth: number }
  | { readonly _tag: "Stopped" }
  /** What it came to is still to be kept. */
  | { readonly _tag: "Answered"; readonly answer: Answered };
interface KnownCall {
  /** Is answered once Loft has kept that the agent makes it. */
  readonly kept: Deferred.Deferred<void>;
  phase: Phase;
}

/** The calls that the program makes of Loft's tools. */
export const makeCalls = Effect.fnUntraced(function* ({
  tools,
  toolsets,
  show,
  isOver,
  isPaused,
  isAtRest,
  changed,
}: CallsOptions) {
  let offered = toolsets;
  /** Those of a step, from when they are heard of until what they came to is kept. */
  const calls = new Map<CallId, KnownCall>();
  const callOf = (callId: CallId): KnownCall => {
    const call = calls.get(callId) ?? { kept: Deferred.makeUnsafe<void>(), phase: { _tag: "Waiting" } };
    calls.set(callId, call);
    return call;
  };
  const deepen = (call: KnownCall, by: number): void => {
    if (call.phase._tag === "Running") {
      call.phase = { ...call.phase, depth: call.phase.depth + by };
    }
  };
  let held: HeldAnswer | undefined;
  /** Is answered if the program gets it after all. */
  let letGo = Deferred.makeUnsafe<void>();
  const allTools = (): ReadonlyArray<Tool> => [...tools, ...offered.flatMap((toolset) => toolset.tools)];
  const answer = Effect.fnUntraced(function* (call: KnownCall, { callId, name, input }: Omit<Call, "signal">) {
    yield* Deferred.await(call.kept);
    const tool = allTools().find((one) => one.name === name);
    if (tool === undefined) {
      return { output: { text: `There is no tool ${name}` }, isError: true };
    }
    const mayBegin = Effect.suspend(() => (isAtRest() ? Effect.never : Effect.void));
    const needsEnd = Effect.map(mayBegin, () => {
      deepen(call, 1);
      return () => {
        deepen(call, -1);
        changed();
      };
    });
    yield* tool.resumable ? Effect.void : mayBegin;
    call.phase = { _tag: "Running", name, depth: tool.resumable ? 0 : 1 };
    // One that others have waited for may be all that kept the session from its rest.
    changed();
    show();
    return yield* answerOf(tool, input, { callId, resumes: isOver }).pipe(
      Effect.provideService(CallNeedsEnd, needsEnd),
      Effect.catchDefect(() => Effect.succeed({ output: { text: BROKE }, isError: true })),
    );
  });
  /** Gives the program the answer that was held, or forgets it, as another program finds it in its lines. */
  const endHold = (how: "give" | "forget"): void => {
    const before = letGo;
    letGo = Deferred.makeUnsafe();
    held = undefined;
    if (how === "give") {
      Deferred.doneUnsafe(before, Effect.void);
    }
  };
  const fibers = yield* FiberSet.make<Answered>();
  const runCall = yield* FiberSet.runtime(fibers)();

  return {
    /** What each request has the schemas of. An agent finds the others from a script. */
    listed: (): ReadonlyArray<Tool> => [
      ...tools,
      ...offered.flatMap((toolset) => (toolset.isDeferred ? [] : toolset.tools)),
    ],
    /** From now on these are there beside Loft's own. Answers whether that is another list. */
    offer: (wanted: OpenOptions["toolsets"]): boolean => {
      const isNew = wanted !== offered;
      offered = wanted;
      return isNew;
    },
    /** Runs it once Loft has kept that the agent makes it. */
    call: ({ signal, ...asked }: Call): Effect.Effect<Answered> =>
      Effect.suspend(() => {
        const { callId, name } = asked;
        const own = callOf(callId);
        const answered = Effect.gen(function* () {
          const said = yield* answer(own, asked);
          own.phase = { _tag: "Answered", answer: said };
          const isLast = [...calls.values()].every(({ phase }) => phase._tag === "Answered");
          if (isPaused() && isLast) {
            held = { ...said, callId, name };
            changed();
            yield* Deferred.await(letGo);
          }
          changed();
          return said;
        });
        const stopped = Effect.sync(() => {
          own.phase = own.phase._tag === "Running" ? { _tag: "Stopped" } : own.phase;
        });
        return Fiber.join(runCall(Effect.ensuring(answered, stopped), { signal }));
      }),
    /** Loft has kept that the agent makes this call. */
    kept: (callId: CallId): void => {
      Deferred.doneUnsafe(callOf(callId).kept, Effect.void);
      // The model was still writing, so what is held was not the last of the step, and this one waits for it.
      if (held !== undefined && held.callId !== callId) {
        endHold("give");
      }
    },
    /** What it came to is kept too. */
    ended: (callId: CallId): void => {
      calls.delete(callId);
    },
    held: () => held,
    letGo: endHold,
    /** Whether the answer that is held is the only one that is not kept. */
    isAloneHeld: () => held !== undefined && calls.size === 1,
    /**
     * Whether the step is at its calls, and all that still go on would go on in the next process too. The program runs
     * one after another, so those behind the one that runs have not begun, and nothing is lost of them.
     */
    canBeLeft: () => {
      const all = [...calls.values()];
      return (
        all.some(({ phase }) => phase._tag === "Running") &&
        all.every(({ kept, phase }) =>
          phase._tag === "Waiting" ? Deferred.isDoneUnsafe(kept) : phase._tag === "Running" && phase.depth === 0,
        )
      );
    },
    /** What it answered, as long as that is not kept. */
    answered: (callId: CallId): Answered | undefined => {
      const phase = calls.get(callId)?.phase;
      return phase?._tag === "Answered" ? phase.answer : undefined;
    },
    shown: (): EngineLive["tools"] =>
      [...calls].flatMap(([callId, { phase }]) => (phase._tag === "Running" ? [{ callId, name: phase.name }] : [])),
    stopAll: FiberSet.clear(fibers),
  };
});
