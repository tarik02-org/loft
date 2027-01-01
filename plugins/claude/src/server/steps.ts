import { throughOutages } from "@loft/database/statements";
import { tokensOf } from "@loft/domain/Usage";
import { EngineFailed } from "@loft/engine/Engine";
import type { EngineEvent, OpenOptions } from "@loft/engine/Engine";
import { withoutTools } from "@loft/plugin/server/toolsInTime";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import type { SessionRows } from "./SessionRows.ts";
import type { makeCalls } from "./calls.ts";
import type { Run, RunEvent } from "./openRun.ts";
import type { Outbox } from "./outbox.ts";
import type { RunController } from "./runController.ts";
import { isOwn } from "./isolation.ts";
import type { Begun, Said } from "./said.ts";
import { endCompaction, failCompaction, isWorking, NO_PROGRAM, runningOf } from "./sessionState.ts";
import type { SessionState } from "./sessionState.ts";
import type { SummingBeside } from "./summingBeside.ts";
import type { TurnJournal } from "./turnJournal.ts";

const NAME = "Claude Agent";
/** How long the program gets to end what a person stops. */
const TIME_TO_STOP = "10 seconds";
/** A wrong key does not become right: the program would try it for some minutes. */
const TRIES_OF_A_KEY = 2;
/** What Claude Code says of a session that it cannot go on with: the last is one that it has begun, and Loft heard nothing of. */
const LOST =
  /No conversation found with session ID|No message found with message\.uuid|Session ID \S+ is already in use/;
const isLostThere = ({ cause }: EngineFailed): boolean => cause instanceof Error && LOST.test(cause.message);

/** What the session is told, one after another, by whoever has something to say. */
export type Step =
  | { readonly _tag: "Look" }
  | { readonly _tag: "Show" }
  | RunEvent
  | { readonly _tag: "Stop"; readonly done: Deferred.Deferred<void> }
  | { readonly _tag: "StopLate"; readonly run: symbol }
  | { readonly _tag: "Pause" };

interface StepsOptions {
  readonly state: SessionState;
  readonly rows: Pick<SessionRows, "dropMessages" | "forget" | "giveBackMessages" | "known">;
  readonly sink: OpenOptions["sink"];
  readonly outbox: Outbox;
  readonly calls: Pick<Effect.Success<ReturnType<typeof makeCalls>>, "listed" | "shown" | "stopAll">;
  readonly journal: TurnJournal;
  readonly runs: RunController;
  readonly tell: (step: Step) => void;
  /** There is something new to be shown; and it is shown now. */
  readonly show: () => void;
  readonly shows: () => void;
  readonly beside: Pick<SummingBeside, "drop" | "summedUp">;
  readonly breakWith: (error: EngineFailed) => Effect.Effect<void>;
}

/** Does what the session is told. */
export const makeSteps = Effect.fnUntraced(function* ({
  state,
  rows,
  sink,
  outbox,
  calls,
  journal: { record, endTurn },
  runs: { look, rest, closeRun, takeBack },
  tell,
  show,
  shows,
  beside,
  breakWith,
}: StepsOptions) {
  const scope = yield* Effect.scope;

  /** Loft hands these over again. It is told first, or they would be lost if the server stopped in between. */
  const giveBack = Effect.fnUntraced(function* (uuids: ReadonlyArray<string>) {
    const messageIds = uuids.flatMap((uuid) => outbox.messageOf(uuid) ?? []);
    yield* record(messageIds.map((messageId): EngineEvent => ({ _tag: "GivenBack", messageId })));
    yield* throughOutages(rows.giveBackMessages(uuids));
  });

  const stopNow = Effect.fnUntraced(function* () {
    yield* giveBack(outbox.giveUpWaiting());
    yield* beside.drop;
    if (state.program._tag === "Starting") {
      yield* Fiber.interrupt(state.program.fiber);
      state.program = NO_PROGRAM;
      show();
    }
    if (state.compaction?.isAsked === true && state.turn === "none" && !outbox.hasGiven()) {
      // Before it counts as at rest, or the program would get the time to end the summary. It is not interrupted, as it
      // would write down that this was cancelled, which the model reads from then on.
      yield* closeRun;
    }
    failCompaction(state, "It was stopped");
    const running = runningOf(state);
    if (running === undefined) {
      if (state.turn !== "none") {
        yield* endTurn([], { _tag: "Ended", state: "stopped", failureKind: "cancelled" });
      }
      yield* rest;
      return;
    }
    if (!isWorking(state, outbox)) {
      yield* rest;
      return;
    }
    state.isStopping = true;
    const { name, program } = running;
    yield* Effect.gen(function* () {
      yield* Effect.sleep(TIME_TO_STOP);
      tell({ _tag: "StopLate", run: name });
    }).pipe(Effect.forkIn(scope));
    const cancelled = yield* program.interrupt.pipe(
      Effect.timeout(TIME_TO_STOP),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );
    outbox.settle(cancelled);
    yield* giveBack(cancelled);
    yield* rest;
  });

  /** Without them its agent would say that it can do nothing, so nobody goes on with this program. */
  const begun = Effect.fnUntraced(function* (run: Run, { tools }: Begun) {
    const has = calls.listed().length === 0 || tools.some(isOwn);
    if (!has) {
      yield* Effect.logWarning("A program did not take in Loft's tools", { program: NAME });
      const cause = new Error(withoutTools(NAME, run.host));
      return yield* breakWith(new EngineFailed({ operation: "start", cause }));
    }
    if (!run.hasTools) {
      run.hasTools = true;
      const took = Duration.format(Duration.millis((yield* Clock.currentTimeMillis) - run.since));
      yield* Effect.logInfo("A program has taken in Loft's tools", { program: NAME, took });
      show();
    }
    return undefined;
  });

  const hear = Effect.fnUntraced(function* (run: Run, said: Said) {
    const { program, translate } = run;
    if (said.type === "system" && said.subtype === "init") {
      return yield* begun(run, said);
    }
    if (said.type === "command_lifecycle") {
      outbox.hears(said.command_uuid);
      return;
    }
    if (said.type === "stream_event" && (said.event.type === "message_start" || said.event.type === "message_stop")) {
      state.isAnswering = said.event.type === "message_start";
    }
    if (said.type === "system" && said.subtype === "status") {
      if (said.compact_result !== "success") {
        state.isSummingUp = said.status === "compacting";
      }
      return;
    }
    if (said.type !== "result") {
      const { events, work } = translate.said(said);
      if (work !== undefined) {
        yield* sink.measured(work);
        // Known here already: what an answer took is told with the next event, which may be the end of a long call.
        if (work._tag === "ModelCall" && work.used !== undefined && work.outcome !== "error") {
          state.context = tokensOf(work.used);
        }
      }
      // Outside of a turn there is only a summary that was asked for. What it took is known at its end.
      const isOfTurn = state.turn !== "none";
      const summary = events.find((event) => event._tag === "Compacted");
      if (!isOfTurn && summary !== undefined && state.compaction !== undefined) {
        state.compaction.summary = summary;
      }
      if (summary !== undefined) {
        yield* beside.summedUp;
      }
      yield* record(isOfTurn ? events : events.filter(({ _tag }) => _tag !== "Item" && _tag !== "Compacted"));
      if (summary !== undefined) {
        state.isSummingUp = false;
      }
      if (said.type === "stream_event") {
        show();
      }
      if (
        said.type === "system" &&
        said.subtype === "api_retry" &&
        // It would wait for a limit for hours, and nobody would know why.
        (said.usage_limit !== undefined || (said.error_status === 401 && said.attempt >= TRIES_OF_A_KEY)) &&
        !state.hasGivenUp
      ) {
        state.hasGivenUp = true;
        yield* Effect.forkIn(Effect.ignore(program.interrupt), scope);
      }
      return;
    }
    state.isAnswering = false;
    state.isSummingUp = false;
    const { told: last, ended } = translate.end(
      state.hasGivenUp ? { ...said, subtype: "success", is_error: true } : said,
      state.isStopping && !state.hasGivenUp,
    );
    state.hasGivenUp = false;
    if (state.compaction?.isAsked === true && state.turn === "none") {
      const { summary } = state.compaction;
      if (summary === undefined) {
        failCompaction(state, "There's nothing to compact yet.");
      } else {
        const end = ended();
        yield* record([{ ...summary, ...("used" in end ? { used: end.used } : {}) }]);
        endCompaction(state, Effect.void);
      }
    } else if (state.turn !== "none") {
      yield* endTurn(last, ended());
    }
    yield* look;
    yield* rest;
  });

  /** A program that is closed meanwhile never says its end. */
  const isSummingUp = () => state.isSummingUp && runningOf(state) !== undefined;
  let isShownSummingUp = false;
  const isStarting = () =>
    state.program._tag === "Starting" || (runningOf(state)?.hasTools === false && isWorking(state, outbox));

  const act = Effect.fnUntraced(function* (step: Step) {
    const running = runningOf(state);
    switch (step._tag) {
      case "Look":
        return yield* look;
      case "Show":
        shows();
        isShownSummingUp = isSummingUp();
        return yield* sink.live({
          partial: running?.translate.partial() ?? null,
          tools: calls.shown(),
          ...(isShownSummingUp ? { isSummingUp: true } : {}),
          ...(isStarting() ? { isStarting: true } : {}),
        });
      case "Started":
        state.program = { _tag: "Running", run: step.run };
        state.isSummingUp = false;
        show();
        yield* look;
        return yield* rest;
      case "Unreached": {
        const { reason, isUnable } = step.why;
        state.program = NO_PROGRAM;
        show();
        failCompaction(state, reason);
        const unheard = outbox.leaveUnheard();
        if (state.turn !== "none" || unheard.length > 0) {
          yield* sink.record([
            ...unheard.map(({ id: messageId, uuid }): EngineEvent => ({ _tag: "Taken", messageId, nativeId: uuid })),
            {
              _tag: "Ended",
              state: "failed",
              reason,
              ...(isUnable ? { isUnable, failureKind: "transient" as const } : {}),
            },
          ]);
        }
        state.turn = "none";
        return yield* rest;
      }
      case "Said":
        return running?.name === step.run ? yield* hear(running, step.said) : undefined;
      case "Ended":
        if (running?.name !== step.run) {
          return undefined;
        }
        if (state.harness !== undefined && isLostThere(step.error)) {
          // Whoever opens it again is told that there is none, and hands over what was said to another one.
          yield* rows.forget;
          return yield* breakWith(step.error);
        }
        if (isWorking(state, outbox) && !(yield* takeBack(running))) {
          return yield* breakWith(step.error);
        }
        yield* Effect.logWarning("A program ended while it had nothing to do", { error: step.error });
        yield* closeRun;
        return yield* look;
      case "Pause":
        return undefined;
      case "Stop":
        yield* stopNow();
        return Deferred.doneUnsafe(step.done, Effect.void);
      case "StopLate": {
        if (running?.name !== step.run || !state.isStopping) {
          return undefined;
        }
        // It does not answer.
        const { translate } = running;
        const { told: last, ended } = translate.end({ subtype: "success", is_error: false }, true);
        yield* calls.stopAll;
        yield* closeRun;
        const left = outbox.givenNames();
        outbox.settleAll();
        // It may have taken some, and said nothing of that.
        const taken = yield* rows.known(left);
        yield* throughOutages(rows.dropMessages([...taken]));
        yield* giveBack(left.filter((uuid) => !taken.has(uuid)));
        if (state.turn !== "none") {
          yield* endTurn(last, ended());
        }
        return yield* rest;
      }
    }
  });

  /** One step after another, so nothing here has to be guarded against anything else. */
  return (step: Step) =>
    Effect.tap(act(step), () =>
      Effect.sync(() => {
        if (isSummingUp() !== isShownSummingUp) {
          show();
        }
      }),
    );
});
