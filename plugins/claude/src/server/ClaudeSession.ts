import { EngineFailed, SessionLost } from "@loft/engine/Engine";
import type {
  EngineSession,
  LateResult,
  LeaseLost,
  NewMessage,
  OpenOptions,
  SessionSettings,
} from "@loft/engine/Engine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Struct from "effect/Struct";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { Place } from "./Place.ts";
import type { Programs } from "./Programs.ts";
import { forkRows, makeSessionRows } from "./SessionRows.ts";
import type { KeptMessage } from "./SessionRows.ts";
import { makeCalls } from "./calls.ts";
import type { Begins } from "./isolation.ts";
import { contentOf, makeOutbox } from "./outbox.ts";
import { makePausing } from "./pausing.ts";
import { makeRunController } from "./runController.ts";
import { isBusy, isWorking, makeSessionState, runningOf } from "./sessionState.ts";
import type { Compaction } from "./sessionState.ts";
import { makeSessionStore } from "./sessionStore.ts";
import { makeSteps } from "./steps.ts";
import type { Step } from "./steps.ts";
import { makeSummingBeside } from "./summingBeside.ts";
import { makeTurnJournal } from "./turnJournal.ts";

/** How long the program gets to say that it has a message. */
const TIME_TO_HEAR = "5 seconds";
/** The program hands over what it writes down about a tenth of a second after it has said it. */
const TIME_TO_WRITE = "1 second";

interface SessionOptions extends OpenOptions {
  readonly place: Place;
  readonly programs: Programs;
}

/**
 * An agent of the Claude Agent SDK, whose program is started once there is something to do. All that happens goes
 * through one queue, so nothing here has to be guarded against anything else.
 */
export const openSession = Effect.fn("ClaudeSession.open")(function* ({
  id,
  from,
  unsure,
  tools,
  toolsets,
  sink,
  place,
  programs,
}: SessionOptions) {
  const native = from._tag === "Resume" ? from.native : id;
  const rows = yield* makeSessionRows(native);
  if (from._tag === "New") {
    yield* rows.begin(from.seed);
  } else if (from._tag === "Fork" && (yield* rows.find) === undefined && !(yield* forkRows(from, native))) {
    return yield* new SessionLost({});
  }
  const session = yield* rows.find;
  if (session === undefined) {
    return yield* new SessionLost({});
  }
  const { seed, forkOf, forkAt } = session;
  if (from._tag !== "Resume") {
    yield* sink.record([{ _tag: "Opened", native }]);
  }
  const state = makeSessionState(session.hasBegun, session.harness ?? undefined);

  const scope = yield* Effect.scope;
  // It closes after the session has said that this is no stop, though its programs are opened later.
  const runs = yield* Scope.fork(scope);
  const random = yield* SecureRandom.SecureRandom;

  const outbox = yield* makeOutbox(rows, unsure);

  const steps = yield* Queue.unbounded<Step>();
  const tell = (step: Step) => {
    Queue.offerUnsafe(steps, step);
  };
  const idle = yield* Latch.make(!outbox.hasWaiting());
  const broken = yield* Deferred.make<never, EngineFailed>();

  const breakWith = (error: EngineFailed) =>
    Effect.sync(() => {
      state.isOver = true;
      Deferred.doneUnsafe(broken, Effect.fail(error));
    });
  const lines = yield* makeSessionStore({
    rows,
    isElsewhere: () => state.harness !== undefined,
    line: session.line ?? undefined,
    after: state.hasBegun ? undefined : (forkAt ?? undefined),
    guard: sink.inTransaction.guard,
    breakWith,
  });
  const begins = (): Begins => {
    if (state.hasBegun) {
      // After a cut a program elsewhere may have gone on with what nobody heard.
      const at = state.harness === undefined ? undefined : lines.last().spoken;
      return { _tag: "Resume", ...(at === undefined ? {} : { at }) };
    }
    return forkOf === null || forkAt === null ? { _tag: "New" } : { _tag: "Fork", native: forkOf, at: forkAt };
  };

  let isToShow = false;
  const show = () => {
    if (!isToShow) {
      isToShow = true;
      tell({ _tag: "Show" });
    }
  };
  const calls = yield* makeCalls({
    tools,
    toolsets,
    show,
    isOver: () => state.isOver,
    isPaused: () => state.isPaused || state.ahead?._tag === "Ready",
    isAtRest: () => state.isAtRest,
    changed: () => {
      if (state.isPaused || state.ahead?._tag === "Ready") {
        tell({ _tag: "Pause" });
      }
    },
  });

  const journal = yield* makeTurnJournal({ state, rows, lines, sink, outbox, calls, show });
  const pausing = yield* makePausing({ state, rows, lines, outbox, calls, journal });
  const controller = yield* makeRunController({
    place,
    native,
    programs,
    rows,
    store: lines.store,
    begins,
    calls,
    scope: runs,
    emit: tell,
    state,
    outbox,
    seed,
    owed: yield* journal.takeUp(session.model),
    idle,
    written: lines.written,
    breakWith,
  });
  const beside = makeSummingBeside({
    state,
    rows,
    lines,
    sink,
    outbox,
    calls,
    journal,
    runs: controller,
    tell,
    scope,
    place,
    native,
    programs,
  });
  /** Goes on with a turn that an earlier process left. */
  const goOn = Effect.gen(function* () {
    state.turn = "goesOn";
    yield* Latch.close(idle);
    tell({ _tag: "Look" });
  });

  const act = yield* makeSteps({
    state,
    rows,
    sink,
    outbox,
    calls,
    journal,
    runs: controller,
    tell,
    show,
    shows: () => {
      isToShow = false;
    },
    beside,
    breakWith,
  });
  yield* Queue.take(steps).pipe(
    Effect.flatMap(act),
    Effect.andThen(pausing.look),
    Effect.andThen(beside.look),
    Effect.forever,
    Effect.tapCause((cause) =>
      state.isOver ? Effect.void : breakWith(new EngineFailed({ operation: "work", cause })),
    ),
    // BOUNDARY: breakWith reports the entire worker fiber failure to the session before this fork ends.
    Effect.ignoreCause,
    Effect.forkScoped,
  );
  // Closed after this, so whatever runs knows by then that it is no stop.
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      state.isOver = true;
      if (state.turn !== "none") {
        // So that a call that waits now is known to the next process, which can then hand over its result.
        yield* Effect.timeoutOption(lines.allWritten, TIME_TO_WRITE);
      }
      // The calls after it: it would write down that they failed.
      yield* controller.closeRun;
      yield* calls.stopAll;
      yield* Effect.timeoutOption(lines.written, TIME_TO_WRITE);
    }),
  );

  const orBroken = <A, E>(effect: Effect.Effect<A, E>) => Effect.raceFirst(effect, Deferred.await(broken));

  const engineSession: EngineSession = {
    held: outbox.held,
    configure: Effect.fnUntraced(function* (given: SessionSettings) {
      // It gives up at once at such a limit, whatever comes next.
      const wanted = Struct.omit(given, ["managesRetries"]);
      if (state.settings !== undefined && Equal.equals(state.settings, wanted)) {
        return "now";
      }
      const harness = yield* place.keeperOf(wanted.model.id);
      const { settings, program } = state;
      if (settings !== undefined && (isWorking(state, outbox) || program._tag === "Starting")) {
        return "later";
      }
      if (harness !== state.harness) {
        if (state.hasBegun) {
          return "later";
        }
        yield* rows.livesIn(harness);
        state.harness = harness;
      }
      state.settings = wanted;
      state.isOutdated = true;
      tell({ _tag: "Look" });
      return "now";
    }),
    offer: Effect.fnUntraced(function* (wanted: Parameters<EngineSession["offer"]>[0]) {
      if (!calls.offer(wanted)) {
        return;
      }
      state.isOutdated = true;
      const working = runningOf(state);
      if (working !== undefined && isWorking(state, outbox)) {
        // The next program has the new list alone, without what is gone.
        yield* working.toolServer.change;
      }
    }),
    submit: Effect.fnUntraced(function* (message: NewMessage) {
      const kept: KeptMessage = {
        id: message.id,
        uuid: yield* random.uuidV4(),
        content: contentOf(message),
      };
      if (!(yield* rows.keepMessage(kept))) {
        return;
      }
      const isSteering = state.turn !== "none" && runningOf(state) !== undefined;
      const reached = outbox.add(kept);
      yield* Latch.close(idle);
      tell({ _tag: "Look" });
      if (isSteering) {
        // A call that ends now is followed by the message, and not by an answer without it.
        yield* orBroken(Effect.timeoutOption(Deferred.await(reached), TIME_TO_HEAR));
      }
    }),
    settled: orBroken(Latch.await(idle)),
    stop: Effect.gen(function* () {
      const done = yield* Deferred.make<void>();
      tell({ _tag: "Stop", done });
      yield* orBroken(Effect.andThen(Deferred.await(done), Latch.await(idle)));
    }),
    pause: Effect.suspend(() => {
      state.isPaused = true;
      tell({ _tag: "Pause" });
      return orBroken(pausing.paused);
    }),
    carryOn: Effect.gen(function* () {
      if (!(yield* rows.takePause)) {
        return false;
      }
      yield* goOn;
      return true;
    }),
    compact: Effect.fnUntraced(function* (keep?: string) {
      const isLater = isBusy({ turn: state.turn, compaction: undefined }, outbox);
      // One that is not done yet is for whoever asks meanwhile too.
      const compaction: Compaction = state.compaction ?? {
        done: Deferred.makeUnsafe<void, EngineFailed>(),
        isAsked: false,
      };
      if (keep !== undefined && !compaction.isAsked) {
        compaction.keep = keep;
      }
      state.compaction = compaction;
      const { done } = compaction;
      yield* Latch.close(idle);
      tell({ _tag: "Look" });
      // While it works, which may be for days, nobody waits here: it is done after the turn.
      if (!isLater) {
        yield* orBroken(Effect.andThen(Deferred.await(done), Latch.await(idle)));
      }
    }),
    aside: Effect.fnUntraced(function* (question: string) {
      const run = runningOf(state);
      if (run === undefined || isBusy(state, outbox)) {
        return yield* new EngineFailed({ operation: "aside", cause: new Error("Its program does not rest") });
      }
      const text = yield* orBroken(run.program.aside(question));
      // Without an answer to this, or once something else goes on, the end of the next turn tells it.
      const totals = yield* Effect.orElseSucceed(run.program.totals, () => undefined);
      const isAlone = runningOf(state) === run && !isBusy(state, outbox);
      return { text, used: totals === undefined || !isAlone ? {} : run.translate.beside(totals) };
    }),
    finish: Effect.fnUntraced(function* (results: ReadonlyArray<LateResult>) {
      return yield* Effect.gen(function* () {
        if ((yield* journal.writeLate(results)) === undefined) {
          return false;
        }
        yield* goOn;
        return true;
      }).pipe(
        Effect.catchTag("LeaseLost", (cause: LeaseLost) =>
          Effect.fail(new EngineFailed({ operation: "finish", cause })),
        ),
      );
    }),
  };
  return engineSession;
});
