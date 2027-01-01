import type { LeaseLost } from "@loft/engine/Engine";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";

import { isAside, isOutput, stoppedBy } from "./scriptCalls.ts";
import type { ScriptRecord } from "./ScriptJournal.ts";
import { STOP } from "./ScriptVm.ts";
import type { CallAnswer, Heard, MadeCall, ScriptEnd, ScriptStart, ScriptVm } from "./ScriptVm.ts";

/** How long a script may compute without waiting for a call. */
const TIME_TO_REST = Duration.minutes(1);
/** After how long a script that waits gives back its thread. It is run again up to there once there is an answer. */
const TIME_TO_SLEEP = Duration.seconds(10);

const failed = (text: string): ScriptEnd => ({ isError: true, text, printed: [] });

const ENDLESS = failed(
  `The script computed for ${Duration.toSeconds(TIME_TO_REST)} seconds without a call, and was ended.`,
);
const DIVERGED = failed(
  "The server stopped while the script ran. Run again up to there, the script made other calls than before, so it was ended. What it had called before is done, and was not done again: look at how things are before you go on.",
);

export interface EndedScript extends ScriptEnd {
  /** How many calls had no answer yet, and so were stopped, or never made. */
  readonly left: number;
}

/** What a script has called and been answered, as far as it is kept. Its runner adds to it, and people see it. */
export interface ScriptProgress {
  readonly made: Map<number, MadeCall>;
  /** In the order in which the script got them. */
  readonly answers: Array<CallAnswer>;
}
export const progressOf = ({ made, answers }: ScriptRecord): ScriptProgress => ({
  made: new Map(made.map((call) => [call.n, call])),
  answers: [...answers],
});

interface ScriptRun {
  readonly code: string;
  readonly vm: ScriptVm["Service"];
  readonly start: ScriptStart;
  /** What is known of it from before. */
  readonly progress: ScriptProgress;
  readonly journal: {
    readonly made: (calls: ReadonlyArray<MadeCall>) => Effect.Effect<void, LeaseLost>;
    readonly answered: (answers: ReadonlyArray<CallAnswer>, after: number) => Effect.Effect<void, LeaseLost>;
  };
  /** It has got further, by these calls or by answers. */
  readonly changed: (calls: ReadonlyArray<MadeCall>) => Effect.Effect<void>;
  /** Makes a call. `isAgain` if it was cut off before it had an answer, and nobody knows how far it got. */
  readonly make: (call: MadeCall, isAgain: boolean) => Effect.Effect<Pick<CallAnswer, "value" | "isError">>;
  /** One is about to be stopped, by the script or at its time. Answers with what the script is told of it. */
  readonly stopping: (call: MadeCall) => string;
  /** It has ended, and calls that it did not wait for are stopped now. */
  readonly ended: () => void;
}

/**
 * Runs a script up to its end. It may have run before, and been cut off anywhere: then it runs again from its start,
 * gets the answers it had got in the same order, and so comes to where it was without calling anything twice.
 */
export const runScript = Effect.fn("runScript")(function* ({
  code,
  vm,
  start,
  progress: { made, answers },
  journal,
  changed,
  make,
  stopping,
  ended: onEnd,
}: ScriptRun): Effect.fn.Return<EndedScript, LeaseLost, Scope.Scope> {
  const cutOff = new Set(made.keys());
  /** Those that were made here, or have an answer. */
  const settled = new Set(answers.map(({ n }) => n));
  const finished = yield* Queue.unbounded<CallAnswer>();
  const running = yield* FiberMap.make<number>();
  /** What those that the script stopped are answered with. */
  const stopped = new Map<number, string>();
  const stop = Effect.fnUntraced(function* (call: MadeCall) {
    const target = stoppedBy(call, made.values());
    const fiber = target === undefined ? Option.none() : FiberMap.getUnsafe(running, target.n);
    if (target !== undefined && Option.isSome(fiber)) {
      stopped.set(target.n, stopping(target));
      // Its answer is there before this one, so that both are kept or neither is.
      yield* Fiber.interrupt(fiber.value);
    }
    return { value: "", isError: false };
  });

  const launch = Effect.fnUntraced(function* (call: MadeCall) {
    settled.add(call.n);
    yield* FiberMap.run(
      running,
      call.n,
      (call.name === STOP ? stop(call) : make(call, cutOff.has(call.n))).pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* () {
            const answer = Exit.isSuccess(exit)
              ? exit.value
              : { value: stopped.get(call.n) ?? "The call was stopped.", isError: true };
            Queue.offerUnsafe(finished, { n: call.n, at: yield* Clock.currentTimeMillis, ...answer });
          }),
        ),
      ),
    );
  });

  const keepMade = Effect.fnUntraced(function* (calls: ReadonlyArray<MadeCall>) {
    if (calls.length > 0) {
      yield* journal.made(calls);
      calls.forEach((call) => made.set(call.n, call));
      yield* changed(calls);
    }
  });
  /** Keeps what calls have answered since, before the script gets it. */
  const keep = Effect.fnUntraced(function* (first: CallAnswer) {
    const news = [first, ...(yield* Queue.clear(finished))];
    yield* journal.answered(news, answers.length);
    answers.push(...news);
    yield* changed([]);
  });

  /** Runs it from its start for as long as there is something to do. Nothing if it waits for long. */
  const play = Effect.gen(function* () {
    const heard = yield* Queue.unbounded<Heard>();
    const machine = yield* vm.open({
      code,
      start,
      heard: (one) => {
        Queue.offerUnsafe(heard, one);
      },
    });
    const calls: Array<MadeCall> = [];
    const known = answers.length;
    let given = 0;

    const ended = (end: ScriptEnd, unmade = 0): EndedScript => ({
      ...end,
      left:
        unmade +
        calls.filter((call) => !isAside(call) && !answers.slice(0, given).some((answer) => answer.n === call.n)).length,
    });

    /** What it calls until it waits, or how it ended. Calls of its last moments are never made, as nobody waits. */
    const turn = Effect.gen(function* () {
      const news: Array<MadeCall> = [];
      for (;;) {
        const one = yield* Queue.take(heard);
        if (one._tag === "Ended") {
          // What it handed out with its last words counts all the same.
          yield* keepMade(news.filter((call) => isOutput(call) && !made.has(call.n)));
          return ended(one.end, news.filter((call) => !isAside(call)).length);
        }
        if (one._tag === "Rests") {
          return news;
        }
        news.push(one.call);
      }
    }).pipe(Effect.timeoutOrElse({ duration: TIME_TO_REST, orElse: () => Effect.succeed(ended(ENDLESS)) }));

    for (;;) {
      const news = yield* turn;
      if ("text" in news) {
        return news;
      }
      calls.push(...news);
      const isOther = news.some((call) => {
        const before = made.get(call.n);
        return before !== undefined && !(before.name === call.name && Equal.equals(before.input, call.input));
      });
      const next = answers[given];
      if (isOther || (next !== undefined && next.n > calls.length) || (given === known && made.size > calls.length)) {
        return ended(DIVERGED);
      }
      yield* keepMade(news.filter(({ n }) => !made.has(n)));
      // Before that, it may still turn out that nobody waits for one that was cut off.
      if (given >= known) {
        yield* Effect.forEach(
          calls.filter(({ n }) => !settled.has(n)),
          launch,
          { discard: true },
        );
      }
      if (next === undefined) {
        const first = yield* Effect.timeoutOption(Queue.take(finished), TIME_TO_SLEEP);
        if (Option.isNone(first)) {
          return undefined;
        }
        yield* keep(first.value);
      }
      const answer = answers[given];
      if (answer !== undefined) {
        given += 1;
        machine.answer(answer);
      }
    }
  }).pipe(Effect.scoped);

  for (;;) {
    const end = yield* play;
    if (end !== undefined) {
      onEnd();
      return end;
    }
    yield* keep(yield* Queue.take(finished));
  }
}, Effect.scoped);
