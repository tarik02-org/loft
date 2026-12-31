import { CallId } from "@loft/domain/CallId";
import { answerOf, CallNeedsEnd } from "@loft/engine/Tool";
import type { Answered, Tool } from "@loft/engine/Tool";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberMap from "effect/FiberMap";
import * as Latch from "effect/Latch";

import type { RequestId } from "./HarnessTools.ts";

/** A request for one of Loft's tools, which says no more than its name and input. */
export interface Ask {
  readonly request: RequestId;
  readonly name: string;
  readonly input: unknown;
  /** Done too once the program wants none any more. */
  readonly answer: Deferred.Deferred<Answered>;
}

/** A call that the program says it waits for, by its name for it. */
export interface RunningCall extends Pick<Ask, "name" | "input"> {
  readonly id: string;
}

/** For a program that outlives Loft: which requests nobody has answered yet. */
export interface KeptAsks {
  readonly left: ReadonlyArray<{ readonly callId: string; readonly request: RequestId }>;
  readonly ask: (callId: string, request: RequestId) => Effect.Effect<void>;
  readonly answered: (callId: string) => Effect.Effect<void>;
}

/** The requests of an agent in somebody else's program for Loft's tools, and which of its calls they are. */
export const makeHarnessCalls = Effect.fnUntraced(function* ({
  kept = { left: [], ask: () => Effect.void, answered: () => Effect.void },
  tools,
  resumes,
  ended,
}: {
  readonly kept?: KeptAsks;
  readonly tools: () => ReadonlyArray<Tool>;
  /** Whether somebody goes on with the calls, as only Loft stops. */
  readonly resumes: () => boolean;
  readonly ended: (callId: string, answered: Answered) => void;
}) {
  /** By call. Those without an `ask` an earlier process has heard. */
  const known = new Map<string, { readonly request: RequestId; readonly ask?: Ask }>(
    kept.left.map(({ callId, request }) => [callId, { request }]),
  );
  let unmatched: ReadonlyArray<Ask> = [];
  /** The names of their tools. */
  const running = new Map<string, string>();
  /** Each runs once, also while its answer is on the way. */
  const begun = new Set<string>();
  /** In how much of each call nobody could go on with it, until the program has what it came to. */
  const bound = new Map<string, number>();
  const free = Latch.makeUnsafe();
  let rests: "no" | "soon" | "yes" = "no";
  const lookFree = (): void => {
    if (rests === "soon" && bound.size === 0) {
      rests = "yes";
      free.openUnsafe();
    }
  };
  const bind = (callId: string, by: number): void => {
    const depth = (bound.get(callId) ?? 0) + by;
    // One that the agent went on without is over for the program.
    if (depth > 0 && known.has(callId)) {
      bound.set(callId, depth);
    } else {
      bound.delete(callId);
    }
    lookFree();
  };
  const needsEndOf = (callId: string) =>
    Effect.suspend(() => {
      if (rests === "yes") {
        return Effect.never;
      }
      bind(callId, 1);
      return Effect.succeed(() => bind(callId, -1));
    });
  const fibers = yield* FiberMap.make<string>();
  /** Those that go on or wait for their turn, in the order in which they came. */
  let going: ReadonlyArray<{ readonly readOnly: boolean; readonly over: Deferred.Deferred<void> }> = [];
  /** Runs those beside each other that only look, and the others one after another: a call may need what one before it does. */
  const inTurn = <A>(readOnly: boolean, call: Effect.Effect<A>): Effect.Effect<A> =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const own = { readOnly, over: Deferred.makeUnsafe<void>() };
        const before = going.filter((one) => !(readOnly && one.readOnly));
        going = [...going, own];
        return { own, before };
      }),
      ({ before }) =>
        Effect.andThen(
          Effect.forEach(before, (one) => Deferred.await(one.over), { discard: true }),
          call,
        ),
      ({ own }) =>
        Effect.sync(() => {
          going = going.filter((one) => one !== own);
          Deferred.doneUnsafe(own.over, Effect.void);
        }),
    );

  /** Nobody waits for its answer any more. */
  const over = Effect.fnUntraced(function* (callId: string) {
    if (known.delete(callId)) {
      running.delete(callId);
      begun.delete(callId);
      yield* FiberMap.remove(fibers, callId);
      yield* kept.answered(callId);
      bound.delete(callId);
      lookFree();
    }
  });

  return {
    running,
    /** `callsEnd` of a session. */
    end: Effect.suspend(() => {
      rests = rests === "no" ? "soon" : rests;
      lookFree();
      return free.await;
    }),
    isHeard: (callId: string): boolean => known.has(callId),
    /** The request of a call that an earlier process has heard. */
    leftBy: (callId: string): RequestId | undefined => {
      const one = known.get(callId);
      return one?.ask === undefined ? one?.request : undefined;
    },
    hasLeft: (): boolean => [...known.values()].some(({ ask }) => ask === undefined),
    /** Whether one is heard that has not begun. */
    isWaiting: (): boolean =>
      unmatched.length > 0 || [...known].some(([callId, { ask }]) => ask !== undefined && !begun.has(callId)),
    add: (ask: Ask): void => {
      unmatched = [...unmatched, ask];
    },
    drop: (ask: Ask) =>
      Effect.suspend(() => {
        unmatched = unmatched.filter((one) => one !== ask);
        const callId = [...known].find(([, one]) => one.ask === ask)?.[0];
        return callId === undefined ? Effect.void : over(callId);
      }),
    /** Finds out which calls they are, once the program has said which ones there are. */
    match: Effect.fnUntraced(function* (calls: ReadonlyArray<RunningCall>) {
      // One that was taken back may look the same as a call of the next turn.
      unmatched = unmatched.filter(({ answer }) => !Deferred.isDoneUnsafe(answer));
      for (const ask of unmatched) {
        const callId = calls.find(
          ({ id, name, input }) => !known.has(id) && name === ask.name && Equal.equals(input, ask.input),
        )?.id;
        if (callId !== undefined) {
          unmatched = unmatched.filter((one) => one !== ask);
          known.set(callId, { request: ask.request, ask });
          yield* kept.ask(callId, ask.request);
        }
      }
    }),
    /** Runs those that Loft was told of. */
    begin: Effect.fnUntraced(function* (isTold: (callId: string) => boolean) {
      for (const [callId, { ask }] of known) {
        if (ask !== undefined && !begun.has(callId) && isTold(callId)) {
          begun.add(callId);
          const { name, input } = ask;
          const tool = tools().find((one) => one.name === name);
          running.set(callId, name);
          yield* FiberMap.run(
            fibers,
            callId,
            (tool === undefined
              ? Effect.succeed({ output: { text: `There is no tool ${name}` }, isError: true })
              : inTurn(
                  tool.readOnly,
                  Effect.andThen(
                    tool.resumable ? Effect.void : needsEndOf(callId),
                    answerOf(tool, input, { callId: CallId.make(callId), output: () => {}, resumes }),
                  ),
                )
            ).pipe(
              Effect.provideService(CallNeedsEnd, needsEndOf(callId)),
              Effect.catchDefect(() => Effect.succeed({ output: { text: "The tool broke." }, isError: true })),
              Effect.map((answered) => {
                ended(callId, answered);
              }),
            ),
          );
        }
      }
    }),
    /** Gives the program the answer. It is over once that has it in the conversation. */
    answer: (callId: string, answered: Answered): void => {
      const ask = known.get(callId)?.ask;
      if (ask !== undefined) {
        Deferred.doneUnsafe(ask.answer, Effect.succeed(answered));
      }
    },
    over,
    clear: Effect.suspend(() => {
      unmatched = [];
      return Effect.forEach([...known.keys()], over, { discard: true });
    }),
  };
});
export type HarnessCalls = Effect.Success<ReturnType<typeof makeHarnessCalls>>;
