import { factsOf } from "@loft/domain/ToolFacts";
import * as Tool from "@loft/engine/Tool";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import type * as Scope from "effect/Scope";

import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { Stopping } from "../site/Stopping.ts";
import { endingOf, isLeft, LONGEST_SHOWN, TIME_TO_STOP } from "./heldCall.ts";
import type { HeldCall, HeldExit } from "./heldCall.ts";

// Even a browser call can ask for ten minutes.
const LIMIT = Duration.toMillis(Duration.minutes(11));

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
export const makeRunHeld = Effect.fn("makeRunHeld")(function* () {
  const { hide } = yield* KnownSecrets;
  const stopping = yield* Stopping;
  return Effect.fnUntraced(function* (
    one: HeldCall,
    tool: Tool.Tool,
    { scope, resumes, waits, waited, tellSilences, changed, printed, ended }: Around,
  ) {
    const active = Latch.makeUnsafe(true);
    const timeout = Effect.gen(function* () {
      const since = one.since;
      const deadline = (yield* Clock.currentTimeMillis) + LIMIT;
      for (;;) {
        yield* active.await;
        const remaining = deadline + (one.since - since) - (yield* Clock.currentTimeMillis);
        if (remaining <= 0) {
          return yield* Tool.failed(`${one.name} timed out. Check what it did before trying again.`);
        }
        yield* Effect.sleep(Duration.millis(remaining));
      }
    });
    let waitsFrom = 0;
    const waiting = <A, E, R>(waitingFor: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.gen(function* () {
          if (one.waits === 0) {
            active.closeUnsafe();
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
              active.openUnsafe();
              yield* waited;
            }
          }),
      );
    const silences = (raw: Tool.Silence) => {
      const silence = { ...raw, command: hide(raw.command), printed: hide(raw.printed) };
      return <A, E, R>(quiet: Effect.Effect<A, E, R>) =>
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
    };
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
    const run = tool
      .run(one.input, {
        callId: one.callId,
        inScript: false,
        linkTo: (target) => {
          one.callLink = target;
          changed();
        },
        output: (more, unfinished = () => "", colors) => {
          one.colors = colors;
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
      );
    // Race the join, not the tool: a race waits for the loser's finalizers.
    const bounded = one.isLeavable
      ? run
      : Effect.acquireUseRelease(
          Effect.forkDetach(run, { startImmediately: true }),
          (worker) => Effect.raceFirst(Fiber.join(worker), timeout),
          (worker) => Effect.timeoutOption(Fiber.interrupt(worker), TIME_TO_STOP),
        );
    const fiber = yield* Effect.forkIn(bounded, scope, { startImmediately: true });
    one.fiber = fiber;
    yield* Fiber.await(fiber).pipe(
      Effect.flatMap(ended),
      Effect.ensuring(Effect.sync(() => one.holds.forEach((release) => release()))),
      Effect.forkIn(scope, { startImmediately: true }),
    );
  });
});
