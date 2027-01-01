import { throughOutages } from "@loft/database/statements";
import { CallId } from "@loft/domain/CallId";
import { EngineFailed, SessionLost } from "@loft/engine/Engine";
import type { EngineSession, OpenOptions, SessionSettings } from "@loft/engine/Engine";
import { makeHarnessCalls } from "@loft/plugin/server/HarnessCalls";
import { withoutTools } from "@loft/plugin/server/toolsInTime";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Struct from "effect/Struct";

import { Unreached } from "./AcpProgram.ts";
import { makeSessionRows } from "./SessionRows.ts";
import type { KeptMessage } from "./SessionRows.ts";
import { imageBlock } from "./largeImages.ts";
import { makeLongAnswers } from "./longAnswers.ts";
import { makeSessionLifecycle } from "./sessionLifecycle.ts";
import { makeTurnHandlers } from "./sessionTurn.ts";
import { EMPTY, NOTHING, failedBy, isStarting } from "./sessionTypes.ts";
import type { SessionContext, SessionOptions, SessionState, Step } from "./sessionTypes.ts";
import { messageName, namesIn } from "./updates.ts";

/**
 * An agent in Antigravity. It has a process of its own there, which ends with Loft's connection: an answer that is cut off
 * then stays as it is, and the agent is asked to go on. All goes through one queue, so nothing has to be guarded against
 * anything else.
 */
export const openSession = Effect.fn("AntigravitySession.open")(function* ({
  id,
  from,
  unsure,
  tools,
  toolsets,
  sink,
  keeperOf,
  openRun,
}: SessionOptions) {
  // It names no place where another session could begin.
  if (from._tag === "Fork") {
    return yield* new SessionLost({});
  }

  const native = from._tag === "Resume" ? from.native : id;
  const rows = yield* makeSessionRows(native);
  if (from._tag === "New") {
    yield* rows.begin(from.seed);
  }
  const kept = yield* rows.find;
  if (kept === undefined) {
    return yield* new SessionLost({});
  }
  if (from._tag === "New") {
    yield* sink.record([{ _tag: "Opened", native }]);
  }

  const scope = yield* Effect.scope;
  const clock = yield* Clock.Clock;
  const messages = yield* rows.messages;
  const has = new Set(messages.map((message) => message.id));
  const unread = (hasFailed: boolean) =>
    messages.flatMap(({ content, ...message }) =>
      content === null || message.hasFailed !== hasFailed ? [] : [{ ...message, content }],
    );

  const state: SessionState = {
    harness: kept.harness ?? undefined,
    there: kept.there ?? undefined,
    seed: kept.seed ?? undefined,
    settings: undefined,
    offered: toolsets,
    program: { _tag: "None" },
    runScope: undefined,
    instructed: undefined,
    toldOf: toolsets,
    equipped: "no",
    isSecond: false,
    prompt: 0,
    isAtWork: false,
    isStopping: false,
    isOver: false,
    heardOf: Deferred.makeUnsafe<void>(),
    outcome: undefined,
    last: undefined,
    isBehind: false,
    hasOthers: false,
    isToGoOn: false,
    trouble: undefined,
    rounds: 0,
    said: EMPTY,
    open: new Map(),
    told: new Set(),
    resulted: new Set(),
    counted: NOTHING,
    owed: undefined,
    context: undefined,
    askedAt: 0,
    waiting: unread(false),
    unsent: unread(true),
    taken: [],
    beside: [],
  };

  const steps = yield* Queue.unbounded<Step>();
  const tell = (step: Step): void => {
    Queue.offerUnsafe(steps, step);
  };
  const idle = yield* Latch.make(state.waiting.length === 0);
  const broken = yield* Deferred.make<never, EngineFailed>();
  const breakWith = (operation: string, cause: unknown) =>
    Effect.sync(() => {
      state.isOver = true;
      Deferred.doneUnsafe(broken, Effect.fail(new EngineFailed({ operation, cause })));
    });
  const orBroken = <A, E>(effect: Effect.Effect<A, E>) => Effect.raceFirst(effect, Deferred.await(broken));

  let isToShow = false;
  const show = () => {
    if (!isToShow) {
      isToShow = true;
      tell({ _tag: "Show" });
    }
  };

  const long = makeLongAnswers();
  const listed = () => [
    ...tools,
    long.tool,
    ...state.offered.flatMap((toolset) => (toolset.isDeferred ? [] : toolset.tools)),
  ];
  const calls = yield* makeHarnessCalls({
    tools: () => [...tools, long.tool, ...state.offered.flatMap((toolset) => toolset.tools)],
    resumes: () => state.isOver,
    ended: (callId, answered) => {
      tell({ _tag: "Answered", callId, answered });
    },
  });

  const ctx: SessionContext = {
    state,
    native,
    rows,
    sink,
    scope,
    clock,
    idle,
    calls,
    long,
    openRun,
    listed,
    tell,
    show,
    breakWith,
  };
  const turn = makeTurnHandlers(ctx);
  const lifecycle = makeSessionLifecycle(ctx, turn);

  const act = Effect.fnUntraced(function* (step: Step) {
    switch (step._tag) {
      case "Look":
        return yield* lifecycle.look;

      case "Show":
        isToShow = false;
        return yield* sink.live({
          partial:
            state.said.text === "" && state.said.thinking === ""
              ? null
              : {
                  _tag: "Assistant",
                  text: state.said.text,
                  thinking: state.said.thinking,
                  toolCalls: [],
                  error: null,
                },
          tools: [...calls.running].map(([callId, name]) => ({ callId: CallId.make(callId), name })),
          ...(isStarting(state) ? { isStarting: true } : {}),
        });

      case "Started":
        yield* lifecycle.setRun(step.run, step.scope);
        yield* lifecycle.settleSent(step.run);
        return yield* lifecycle.look;

      case "Unreached":
        state.program = { _tag: "None" };
        if (step.why._tag === "ConversationGone") {
          yield* rows.forget;
          return yield* breakWith("open", step.why);
        }
        return yield* turn.failAll(failedBy(step.why));

      case "Equipped": {
        if (state.program !== step.run) {
          return undefined;
        }
        if (step.hasTools) {
          // There may be others since.
          state.equipped = step.of === state.offered ? "yes" : "no";
          state.isSecond = false;
          return yield* lifecycle.look;
        }
        const { host } = step.run;
        const isLast = state.isSecond;
        state.isSecond = !isLast && state.waiting.length > 0;
        yield* lifecycle.closeRun;
        return yield* isLast
          ? turn.failAll(failedBy(new Unreached({ reason: withoutTools("Antigravity", host) })))
          : lifecycle.look;
      }

      case "Gone":
        if (state.program !== step.run) {
          return undefined;
        }
        yield* lifecycle.closeRun;
        return state.isAtWork
          ? yield* breakWith("run", new Error(step.said === "" ? "Antigravity has ended." : step.said))
          : undefined;

      case "Updated":
        return yield* turn.updated(step.update);

      case "Replied":
        return (yield* turn.replied(step)) ? yield* lifecycle.look : undefined;

      case "Asked":
        calls.add(step.ask);
        return yield* turn.beginCalls;

      case "Dropped":
        return yield* calls.drop(step.ask);

      case "Answered":
        return yield* turn.answered(step.callId, step.answered);

      case "Stop":
        yield* lifecycle.stop;
        return Deferred.doneUnsafe(step.done, Effect.void);

      case "StopLate":
        if (state.isStopping && state.isAtWork && step.prompt === state.prompt) {
          yield* turn.flush;
          yield* sink.record([{ _tag: "Ended", state: "stopped", failureKind: "cancelled", ...turn.paid() }]);
          yield* throughOutages(rows.done(state.taken));
          // Its process goes with it.
          yield* lifecycle.closeRun;
          yield* turn.turnOver;
          yield* turn.rest;
        }
        return undefined;
    }
  });

  let held: ReadonlyArray<string> = unsure.items;
  if (state.there !== undefined && unsure.items.length + unsure.messages.length > 0) {
    const opened = yield* Effect.result(lifecycle.startRun(undefined));
    if (Result.isSuccess(opened)) {
      const { run, scope: own } = opened.success;
      yield* lifecycle.setRun(run, own);
      const found = yield* lifecycle.settleSent(run);
      const names = new Set([
        ...messages.flatMap(({ id: name, content }) =>
          content === null || found.includes(name) ? [messageName(name)] : [],
        ),
        ...namesIn(run.before),
      ]);
      held = unsure.items.filter((one) => names.has(one));
    } else if (opened.failure._tag === "ConversationGone") {
      yield* rows.forget;
      return yield* new SessionLost({});
    }
  }

  yield* Queue.take(steps).pipe(
    Effect.flatMap(act),
    Effect.forever,
    Effect.tapCause((cause) => (state.isOver ? Effect.void : breakWith("work", cause))),
    // BOUNDARY: breakWith reports the entire worker fiber failure to the session before this fork ends.
    Effect.ignoreCause,
    Effect.forkScoped,
  );
  // Closed after this: whatever runs knows by then that it is no stop.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      state.isOver = true;
    }),
  );

  const engineSession: EngineSession = {
    held: new Set([...unsure.messages.filter((one) => has.has(one)), ...held]),
    configure: Effect.fnUntraced(function* (given: SessionSettings) {
      const wanted = Struct.omit(given, ["managesRetries"]);
      if (state.settings !== undefined && Equal.equals(state.settings, wanted)) {
        return "now";
      }
      const keeper = yield* keeperOf(wanted);
      if (state.settings !== undefined && (state.isAtWork || state.waiting.length > 0)) {
        return "later";
      }
      if (keeper !== state.harness) {
        if (state.there !== undefined) {
          return "later";
        }
        yield* rows.livesIn(keeper);
        state.harness = keeper;
        yield* lifecycle.closeRun;
      }
      state.settings = wanted;
      tell({ _tag: "Look" });
      return "now";
    }),
    offer: Effect.fnUntraced(function* (wanted: OpenOptions["toolsets"]) {
      if (wanted === state.offered) {
        return;
      }
      state.offered = wanted;
      state.hasOthers = state.isAtWork;
      if (state.program._tag === "Running") {
        state.toldOf = wanted;
        state.equipped = "no";
        yield* state.program.change;
      }
    }),
    submit: Effect.fnUntraced(function* ({ id: name, text, images }: Parameters<EngineSession["submit"]>[0]) {
      const message: KeptMessage = {
        id: name,
        content: [{ type: "text", text }, ...images.map(imageBlock)],
      };
      if (!(yield* rows.keep(message))) {
        return;
      }
      state.waiting = [...state.waiting, message];
      yield* Latch.close(idle);
      tell({ _tag: "Look" });
    }),
    settled: orBroken(Latch.await(idle)),
    stop: Effect.gen(function* () {
      const done = yield* Deferred.make<void>();
      tell({ _tag: "Stop", done });
      yield* orBroken(Effect.andThen(Deferred.await(done), Latch.await(idle)));
    }),
    callsEnd: orBroken(calls.end),
  };

  return engineSession;
});
