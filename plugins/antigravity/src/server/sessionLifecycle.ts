import { throughOutages } from "@loft/database/statements";
import type { EngineEvent } from "@loft/engine/Engine";
import type { Ask } from "@loft/plugin/server/HarnessCalls";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";

import { Unreached } from "./AcpProgram.ts";
import type { Run } from "./run.ts";
import type { TurnHandlers } from "./sessionTurn.ts";
import { TIME_TO_STOP, cancel, textIn } from "./sessionTypes.ts";
import type { SessionContext } from "./sessionTypes.ts";

export const makeSessionLifecycle = (
  { state, native, rows, sink, scope, long, openRun, listed, tell, show, breakWith }: SessionContext,
  turn: TurnHandlers,
) => {
  const closeRun = Effect.suspend(() => {
    const before = state.runScope;
    state.runScope = undefined;
    state.program = { _tag: "None" };
    state.equipped = "no";
    return before === undefined ? Effect.void : Scope.close(before, Exit.void);
  });

  const startRun = Effect.fnUntraced(function* (instructions: string | undefined) {
    const own = yield* Scope.fork(scope);
    if (state.harness === undefined) {
      return yield* new Unreached({ reason: "The account is gone. Choose another model." });
    }

    const run = yield* openRun({
      harness: state.harness,
      session: native,
      there: state.there,
      instructions,
      listed,
      fitting: long.fitting,
      call: (request, name, input) =>
        Effect.suspend(() => {
          const ask: Ask = { request, name, input, answer: Deferred.makeUnsafe() };
          tell({ _tag: "Asked", ask });
          return Effect.onInterrupt(Deferred.await(ask.answer), () =>
            Effect.sync(() => {
              Deferred.doneUnsafe(ask.answer, Effect.interrupt);
              tell({ _tag: "Dropped", ask });
            }),
          );
        }),
      on: (update) => {
        tell({ _tag: "Updated", update });
      },
    }).pipe(
      Scope.provide(own),
      Effect.onError(() => Scope.close(own, Exit.void)),
    );

    yield* run.ended.pipe(
      Effect.map((why) => {
        tell({ _tag: "Gone", run, said: why });
      }),
      Effect.forkIn(own),
    );

    return { run, scope: own };
  });

  /** What of the messages that it may have is in the conversation. */
  const settleSent = Effect.fnUntraced(function* ({ before }: Run) {
    const texts = before.flatMap((update) =>
      update.sessionUpdate === "user_message_chunk" ? [update.content.text ?? ""] : [],
    );
    const sent = state.waiting.filter(({ isSent }) => isSent === true);
    // It has them as the last ones, or not at all.
    const tail = texts.slice(-Math.max(sent.length, 1)).join("\n");
    const found = sent.filter(({ content }) => tail.includes(textIn(content)));

    if (found.length > 0) {
      state.waiting = state.waiting.filter((message) => !found.includes(message));
      yield* throughOutages(rows.done(found.map((message) => message.id)));
      state.seed = undefined;
      state.unsent = [];
    }

    return found.map((message) => message.id);
  });

  const setRun = Effect.fnUntraced(function* (run: Run, own: Scope.Closeable) {
    state.program = run;
    state.runScope = own;
    state.equipped = "no";

    if (state.toldOf !== state.offered) {
      state.toldOf = state.offered;
      yield* run.change;
    }
    if (state.there === undefined) {
      state.there = run.there;
      yield* throughOutages(rows.named(run.there));
    }
  });

  const equip = Effect.fnUntraced(function* (run: Run) {
    if (state.equipped === "no" && state.runScope !== undefined) {
      state.equipped = "soon";
      const of = state.offered;
      show();
      yield* run.hasTools.pipe(
        Effect.map((hasTools) => {
          tell({ _tag: "Equipped", run, of, hasTools });
        }),
        Effect.forkIn(state.runScope),
      );
    }
  });

  const look = Effect.gen(function* () {
    if (state.settings === undefined || state.waiting.length === 0 || state.isAtWork) {
      return yield* turn.rest;
    }

    const { instructions } = state.settings;
    if (state.program._tag === "Running" && state.instructed !== instructions) {
      // It reads them only as it starts.
      yield* closeRun;
    }

    if (state.program._tag === "None") {
      state.instructed = instructions;
      state.toldOf = state.offered;
      show();

      const fiber = yield* startRun(instructions).pipe(
        Effect.map((started) => {
          tell({ _tag: "Started", ...started });
        }),
        Effect.catchTags({
          Unreached: (why) =>
            Effect.sync(() => {
              tell({ _tag: "Unreached", why });
            }),
          ConversationGone: (why) =>
            Effect.sync(() => {
              tell({ _tag: "Unreached", why });
            }),
        }),
        Effect.tapCause((cause) => breakWith("start", cause)),
        // BOUNDARY: breakWith reports the entire startup fiber failure to the session before this fork ends.
        Effect.ignoreCause,
        Effect.forkIn(scope),
      );
      state.program = { _tag: "Starting", fiber };
      return undefined;
    }

    if (state.program._tag === "Running" && state.equipped !== "yes") {
      return yield* equip(state.program);
    }

    if (state.program._tag === "Running") {
      const run = state.program;
      const chosen = yield* Effect.result(run.choose(state.settings));
      if (Result.isFailure(chosen)) {
        return yield* turn.failAll({
          _tag: "Ended",
          state: "failed",
          reason: `Antigravity does not take this model. ${chosen.failure.message}`,
        });
      }
      yield* turn.give(run);
    }

    return undefined;
  });

  const giveBack = Effect.fnUntraced(function* (given: ReadonlyArray<string>) {
    if (given.length > 0) {
      yield* sink.record(given.map((messageId): EngineEvent => ({ _tag: "GivenBack", messageId })));
      yield* throughOutages(rows.giveBack(given));
    }
  });

  const stop = Effect.gen(function* () {
    const mine = state.waiting.map((message) => message.id);
    state.waiting = [];
    show();
    yield* giveBack(mine);

    if (state.program._tag === "Starting") {
      yield* Fiber.interrupt(state.program.fiber);
      state.program = { _tag: "None" };
    }
    if (state.program._tag !== "Running" || !state.isAtWork) {
      return yield* turn.rest;
    }

    state.isStopping = true;
    yield* cancel(state.program);
    const number = state.prompt;

    return yield* Effect.sleep(TIME_TO_STOP).pipe(
      Effect.map(() => {
        tell({ _tag: "StopLate", prompt: number });
      }),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  });

  return { closeRun, startRun, settleSent, setRun, look, stop };
};
