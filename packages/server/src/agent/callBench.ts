import { asked, orDieAway } from "@loft/database/Store";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";

import { History } from "../history/History.ts";
import { CallMark, markOf } from "../access/callMark.ts";
import { AskedBy } from "../machines/AskedBy.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { cameTo, endingOf, hasEnded, isLeft, leftText, mayLeave, outcomeOf, takeUpAs } from "./heldCall.ts";
import type { HeldCall, HeldExit } from "./heldCall.ts";
import { cutsIn, LeaveCall } from "./LeftCalls.ts";
import type { Bench, BenchOptions } from "./LeftCalls.ts";
import { makeLeavingCalls } from "./leavingCalls.ts";
import { LeftCallStore } from "./LeftCallStore.ts";
import { makeLeftCallWrites } from "./leftCallWrites.ts";
import type { CameTo } from "./leftCallWrites.ts";
import { makeLongWaits } from "./longWaits.ts";
import { makeNowAndThen } from "./nowAndThen.ts";
import { makeRunHeld } from "./runHeld.ts";
import { makeRunningCalls } from "./runningCalls.ts";
import { makeSilenceTelling } from "./silenceTelling.ts";
import { makeToldCalls } from "./toldCalls.ts";
import { TurnSlots } from "./TurnSlots.ts";
import { makeUnreadMessages } from "./unreadMessages.ts";

const NOT_RUN =
  "This was not run. A message was sent to you before it began, and comes next: read that first. Make the call again if it is still right.";

const MESSAGE = { _tag: "Message" } as const;
const ASKED = { _tag: "Asked" } as const;

export interface BenchesOptions {
  readonly wake: (id: Thread.ThreadId) => Effect.Effect<void>;
  /** Something is to be shown of those of a thread. */
  readonly show: (id: Thread.ThreadId) => Effect.Effect<void>;
}

/** Benches: what the calls of one session work with. Each is in the scope of what they work with. */
export const makeBenches = Effect.fn("makeBenches")(function* ({ wake, show }: BenchesOptions) {
  const store = yield* LeftCallStore;
  const going = yield* GoingCalls;
  const digest = yield* Digest.Digest;
  const history = yield* History;
  const writesOf = yield* makeLeftCallWrites();
  const runHeld = yield* makeRunHeld();
  const slots = yield* TurnSlots;
  /** After a bench has closed for its session, it closes itself from here. */
  const outer = yield* Effect.scope;

  return Effect.fn("LeftCalls.bench")(function* (options: BenchOptions) {
    const { threadId, lost, callsOf, printed: hasPrinted } = options;
    const writes = writesOf(options);
    const scope = yield* Effect.scope;
    const stored = yield* orDieAway(asked(store.ofThread(threadId)));
    const unread = makeUnreadMessages();
    const told = makeToldCalls(stored);
    const calls = makeRunningCalls({ threadId, callsOf, going, outer, show });

    const { changed, tellBy } = yield* makeNowAndThen();
    /** Has all who see the thread know which of those that go on wait for what the person types. */
    const tellNeeds = Effect.suspend(() =>
      Effect.forEach(
        calls.all(),
        (one) => {
          const needsPerson = [...one.silences.values()].some(({ isInteractive }) => isInteractive);
          if (one.state._tag !== "Left" || one.needsPerson === needsPerson) {
            return Effect.void;
          }
          one.needsPerson = needsPerson;
          return writes.needsPerson(one, needsPerson);
        },
        { discard: true },
      ),
    );
    yield* tellBy(
      Effect.andThen(
        Effect.suspend(() => show(threadId)),
        tellNeeds,
      ),
    );

    const { leave, leaveOne } = makeLeavingCalls({ scope, calls, told, writes, changed });
    const longWaits = makeLongWaits({
      unread,
      leaveAll: (why) =>
        Effect.suspend(() =>
          Effect.forEach(
            calls.all().filter((one) => one.isLeavable && one.waits === 0),
            (one) => leaveOne(one, { _tag: why }),
            { discard: true },
          ),
        ),
    });
    const tellSilences = makeSilenceTelling({ scope, writes, leave, wake: Effect.suspend(() => wake(threadId)) });

    /** Keeps what one came to that was left, and has its agent know. */
    const finish = Effect.fnUntraced(function* (one: HeldCall, n: number, outcome: CameTo, isQuiet = false) {
      const isSent = yield* writes.outcome(one, n, outcome, isQuiet);
      yield* calls.letGo(one, isSent ? wake(threadId) : Effect.void);
    });
    /** Sees to what a call came to: for the agent that waits for it, or that went on. */
    const ended = Effect.fnUntraced(function* (one: HeldCall, exit: HeldExit) {
      const wasInterrupted = Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause);
      hasEnded(one, wasInterrupted);
      if (!isLeft(one)) {
        calls.drop(one);
        told.keepLate(one, exit);
        yield* Deferred.done(one.answer, exit);
        return;
      }
      const isCutOff = endingOf(one) === undefined && wasInterrupted;
      const n = yield* Deferred.await(one.kept);
      if (n === undefined || isCutOff) {
        yield* calls.letGo(one);
        return;
      }
      yield* finish(one, n, outcomeOf(one, exit), Exit.isSuccess(exit) && Tool.outputOf(exit.value).isQuiet === true);
    });
    const begin = (one: HeldCall, tool: Tool.Tool, call: Pick<Tool.ToolCall, "output" | "resumes">) =>
      runHeld(one, tool, {
        scope,
        resumes: call.resumes,
        waits: Effect.suspend(() => (unread.hasSome() ? leaveOne(one, MESSAGE) : Effect.void)),
        waited: longWaits.lookAgain,
        tellSilences: (silence) => tellSilences(one, silence),
        changed,
        printed: (more) => {
          if (isLeft(one)) {
            changed();
          } else {
            hasPrinted();
            call.output(more);
          }
        },
        ended: (exit) => ended(one, cameTo(one, exit)),
      }).pipe(
        Effect.provideService(LeaveCall, (write) =>
          Effect.gen(function* () {
            const alreadyLeft = isLeft(one);
            if (!alreadyLeft) {
              yield* leaveOne(one, { _tag: "Asked", write });
            }
            if ((yield* Deferred.await(one.kept)) === undefined) {
              return yield* Effect.interrupt;
            }
            // A message or a sibling call in the same script got there first.
            if (alreadyLeft) {
              yield* writes.guarded(write).pipe(Effect.catchTag("LeaseLost", () => Effect.interrupt));
            }
          }),
        ),
      );

    /** The agent that waited for it is stopped. One that it went on without is not over by that. */
    const stopAwaited = (one: HeldCall) =>
      isLeft(one) || one.fiber === undefined
        ? Effect.void
        : Fiber.interrupt(one.fiber).pipe(
            Effect.andThen(Fiber.await(one.fiber)),
            Effect.tap((exit) => Effect.sync(() => told.keepLate(one, cameTo(one, exit)))),
          );

    // Without the thread, nothing that they come to can be kept: whoever has it runs them again.
    yield* Effect.exit(lost).pipe(
      Effect.andThen(
        Effect.suspend(() =>
          Effect.forEach(
            calls.all().filter(isLeft),
            ({ fiber }) => (fiber === undefined ? Effect.void : Fiber.interrupt(fiber)),
            { concurrency: "unbounded", discard: true },
          ),
        ),
      ),
      Effect.forkScoped,
    );

    const bench: Bench = {
      hold: (given, begun) => {
        const tool: Tool.Tool = {
          ...given,
          run: (input, call) =>
            given
              .run(input, call)
              .pipe(
                Effect.provideService(AskedBy, { threadId, callId: call.callId }),
                Effect.provideService(
                  CallMark,
                  Effect.provideService(markOf(given.name, input), Digest.Digest, digest),
                ),
              ),
        };
        calls.know(tool);
        const { name } = tool;
        return {
          ...tool,
          run: (input, call) =>
            Effect.suspend(() => {
              const { callId } = call;
              if (call.inScript) {
                const script = tool.inBackground?.(input) === true ? calls.scriptOf(callId) : undefined;
                return Effect.andThen(
                  script === undefined ? Effect.void : leaveOne(script, ASKED),
                  tool.run(input, call),
                );
              }
              const n = told.numberOf(callId);
              if (n !== undefined) {
                return Effect.succeed(leftText(n, { isInBackground: calls.isInBackground({ name, input }) }));
              }
              if (unread.hasSome() && tool.leavable === true && !begun().has(callId)) {
                told.notRun(callId);
                return Effect.fail(Tool.failed(NOT_RUN));
              }
              return Effect.gen(function* () {
                // One that goes on after a restart has been waited for before.
                const began = begun().has(callId) ? yield* history.calledAt(threadId, callId) : undefined;
                const one = calls.hold({ callId, name, input, since: began ?? (yield* Clock.currentTimeMillis) });
                told.begins(one);
                return yield* begin(one, tool, call).pipe(
                  Effect.andThen(
                    Effect.suspend(() =>
                      calls.isInBackground(one)
                        ? leaveOne(one, ASKED)
                        : unread.hasSome() && mayLeave(one)
                          ? leaveOne(one, MESSAGE)
                          : one.isLeavable
                            ? Effect.asVoid(Effect.forkIn(longWaits.watch(one), scope))
                            : Effect.void,
                    ),
                  ),
                  Effect.andThen(Deferred.await(one.answer)),
                  Effect.onInterrupt(() => stopAwaited(one)),
                );
              }).pipe(slots.during(threadId));
            }),
        };
      },
      heard: Effect.fnUntraced(function* ({ id: messageId, message }) {
        if (!cutsIn(message)) {
          unread.addNews(messageId, yield* Clock.currentTimeMillis);
          yield* longWaits.lookAgain;
        } else if (unread.add(messageId)) {
          yield* Effect.forEach(calls.all().filter(mayLeave), (one) => leaveOne(one, MESSAGE), { discard: true });
        }
      }),
      follow: (events) => {
        for (const event of events) {
          unread.follow(event);
          told.follow(event);
        }
      },
      toldOf: told.toldOf,
      printedBy: told.printedBy,
      lateOf: told.lateOf,
      takeUp: Effect.gen(function* () {
        for (const { callId, n, tool: name, input, needsPerson, isMuted } of stored.filter(({ isOver }) => !isOver)) {
          if (calls.isGoing(callId)) {
            continue;
          }
          const tool = calls.toolOf(name);
          const one = calls.hold({ callId, name, input, since: yield* Clock.currentTimeMillis });
          // If it has printed meanwhile, it does not any more.
          one.needsPerson = needsPerson;
          one.isMuted = isMuted;
          takeUpAs(one, n);
          calls.goesOn(one);
          yield* Deferred.succeed(one.kept, n);
          yield* tool?.resumable === true
            ? begin(one, tool, { output: () => {}, resumes: () => true })
            : Effect.forkIn(finish(one, n, { state: "failed", text: Tool.CUT_OFF }), scope);
        }
        changed();
      }),
      closeWith: calls.closeWith,
      settled: calls.settled,
    };
    return bench;
  });
});
