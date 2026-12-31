import { factsOf } from "@loft/domain/ToolFacts";
import * as Tool from "@loft/engine/Tool";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";

import { Stopping } from "../site/Stopping.ts";
import { endingOf, isLeft, LONGEST_SHOWN } from "./heldCall.ts";
import type { HeldCall, HeldExit } from "./heldCall.ts";

interface Around {
  /** Where it runs. */
  readonly scope: Scope.Scope;
  /** Whether it is to go on with the next process, for as long as its agent waits for it. */
  readonly resumes: () => boolean;
  /** It waits for something that may take any time. */
  readonly waits: Effect.Effect<void>;
  /** That is over. */
  readonly waited: Effect.Effect<void>;
  /** Tells of a silence for as long as that lasts. */
  readonly tellSilences: (silence: Tool.Silence) => Effect.Effect<never>;
  /** What is silent in it is different. */
  readonly changed: () => void;
  readonly printed: (more: string) => void;
  /** Sees to what it came to. */
  readonly ended: (exit: HeldExit) => Effect.Effect<void>;
}

/** Runs the tool of a call, and notes in the call what it prints, what it waits for and what of it is silent. */
export const makeRunHeld = Effect.gen(function* () {
  const stopping = yield* Stopping;
  return Effect.fnUntraced(function* (
    one: HeldCall,
    tool: Tool.Tool,
    { scope, resumes, waits, waited, tellSilences, changed, printed, ended }: Around,
  ) {
    let waitsFrom = 0;
    const waiting = <A, E, R>(waitingFor: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.gen(function* () {
          if (one.waits === 0) {
            waitsFrom = yield* Clock.currentTimeMillis;
          }
          one.waits += 1;
          yield* waits;
        }),
        () => waitingFor,
        () =>
          Effect.gen(function* () {
            one.waits -= 1;
            if (one.waits === 0) {
              one.since += (yield* Clock.currentTimeMillis) - waitsFrom;
              yield* waited;
            }
          }),
      );
    const silences =
      (silence: Tool.Silence) =>
      <A, E, R>(quiet: Effect.Effect<A, E, R>) =>
        Effect.acquireUseRelease(
          Effect.sync(() => {
            one.silences.set(silence.callId, silence);
            changed();
          }),
          () => Effect.raceFirst(quiet, tellSilences(silence)),
          () =>
            Effect.sync(() => {
              one.silences.delete(silence.callId);
              changed();
            }),
        );
    const engineWaits = yield* Tool.CallNeedsEnd;
    // The engine knows of it only for as long as its agent waits for it.
    const needsEnd = Effect.gen(function* () {
      const undo = yield* engineWaits;
      const release = yield* stopping.hold;
      const letGo = () => {
        release();
        // Until its agent is told what it came to, only the engine knows that this may still be lost.
        if (isLeft(one)) {
          undo();
        }
      };
      one.holds.add(letGo);
      return () => {
        one.holds.delete(letGo);
        release();
        undo();
      };
    });
    const fiber = yield* tool
      .run(one.input, {
        callId: one.callId,
        inScript: false,
        linkTo: (target) => {
          one.callLink = target;
          changed();
        },
        output: (more, unfinished = () => "") => {
          one.unfinished = unfinished;
          one.output = Excerpt.clipEnd(`${one.output}${more}`, LONGEST_SHOWN);
          one.printedInAll += more.length;
          printed(more);
        },
        // One that nobody has ended goes on after a restart.
        resumes: () => (isLeft(one) ? endingOf(one) === undefined : resumes()),
      })
      .pipe(
        Effect.mapBoth({
          onSuccess: (output) =>
            one.callLink === undefined ? output : { ...Tool.outputOf(output), callLink: one.callLink },
          onFailure: (failure) =>
            one.callLink === undefined
              ? failure
              : new Tool.ToolFailure({ ...factsOf(failure), message: failure.message, callLink: one.callLink }),
        }),
        Effect.provideService(Tool.CallWaits, waiting),
        Effect.provideService(Tool.CallSilences, silences),
        Effect.provideService(Tool.CallNeedsEnd, needsEnd),
        Effect.provideService(Tool.CallStop, {
          isByAgent: () => endingOf(one)?._tag === "ByAgent",
          cameTo: (output) => {
            one.cameTo = output;
          },
        }),
        Effect.forkIn(scope, { startImmediately: true }),
      );
    one.fiber = fiber;
    yield* Fiber.await(fiber).pipe(
      Effect.flatMap(ended),
      Effect.ensuring(Effect.sync(() => one.holds.forEach((release) => release()))),
      Effect.forkIn(scope, { startImmediately: true }),
    );
  });
});
