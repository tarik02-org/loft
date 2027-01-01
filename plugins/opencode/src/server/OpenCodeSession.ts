import { throughOutages } from "@loft/database/statements";
import { CallId } from "@loft/domain/CallId";
import { EngineFailed, SessionLost } from "@loft/engine/Engine";
import type { EngineSession, LateResult, OpenOptions, SessionSettings } from "@loft/engine/Engine";
import { makeHarnessCalls } from "@loft/plugin/server/HarnessCalls";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Struct from "effect/Struct";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64 from "effect/encoding/Base64";

import { makeSessionRows } from "./SessionRows.ts";
import type { KeptMessage } from "./SessionRows.ts";
import { isGone } from "./api.ts";
import { namesIn } from "./messages.ts";
import { makeSessionLifecycle } from "./sessionLifecycle.ts";
import { makeSyncHandlers } from "./sessionSync.ts";
import { SOON, TIME_TO_HEAR, failedBy, isStarting, isSummingUp, resultItem } from "./sessionTypes.ts";
import type { Delay, SessionContext, SessionOptions, SessionState, Step } from "./sessionTypes.ts";

/**
 * An agent in OpenCode. What was said is there, and is read again after each thing that happens: that is also how Loft
 * learns what went on while it was away. All goes through one queue, so nothing has to be guarded against anything else.
 */
export const openSession = Effect.fn("OpenCodeSession.open")(function* ({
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
  const random = yield* SecureRandom.SecureRandom;
  const clock = yield* Clock.Clock;
  const messages = yield* rows.messages;
  const unread = (hasFailed: boolean): ReadonlyArray<KeptMessage> =>
    messages.flatMap(({ id: name, there: name_, content, ...message }) =>
      content === null || message.hasFailed !== hasFailed ? [] : [{ id: name, there: name_, content }],
    );

  const state: SessionState = {
    harness: kept.harness ?? undefined,
    there: kept.there ?? undefined,
    seed: kept.seed ?? undefined,
    settled: kept.settled ?? undefined,
    settings: undefined,
    offered: toolsets,
    toldOf: toolsets,
    program: { _tag: "None" },
    preparing: undefined,
    isOurs: (kept.there ?? undefined) === undefined,
    isAtWork: false,
    isStopping: false,
    isOver: false,
    ending: undefined,
    outcome: undefined,
    last: undefined,
    awaySince: undefined,
    rounds: new Set(),
    told: new Set(),
    measured: new Set(),
    partial: { of: "", text: "", thinking: "" },
    news: [],
    isShownSummingUp: false,
    messageIds: new Map(messages.map((message) => [message.there, message.id])),
    waiting: unread(false),
    unsent: unread(true),
    sent: new Map(),
    isToWake: false,
    reached: new Map(),
  };

  const steps = yield* Queue.unbounded<Step>();
  const tell = (step: Step): void => {
    Queue.offerUnsafe(steps, step);
  };
  const later = (step: Step, time: Delay) =>
    Effect.sleep(time).pipe(
      Effect.andThen(
        Effect.sync(() => {
          tell(step);
        }),
      ),
      Effect.forkIn(scope),
      Effect.asVoid,
    );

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

  const listed = () => [...tools, ...state.offered.flatMap((toolset) => (toolset.isDeferred ? [] : toolset.tools))];
  const calls = yield* makeHarnessCalls({
    kept: {
      left: yield* rows.asks,
      ask: (callId, request) => throughOutages(rows.ask(callId, request)),
      answered: (callId) => throughOutages(rows.answered(callId)),
    },
    tools: () => [...tools, ...state.offered.flatMap((toolset) => toolset.tools)],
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
    openRun,
    listed,
    tell,
    later,
    show,
    breakWith,
  };
  const sync = makeSyncHandlers(ctx);
  const lifecycle = makeSessionLifecycle(ctx, sync);

  const act = Effect.fnUntraced(function* (step: Step) {
    switch (step._tag) {
      case "Look":
        return yield* lifecycle.look;

      case "Show":
        isToShow = false;
        state.isShownSummingUp = isSummingUp(state.news);
        return yield* sink.live({
          partial:
            state.partial.text === "" && state.partial.thinking === ""
              ? null
              : { _tag: "Assistant", ...Struct.omit(state.partial, ["of"]), toolCalls: [], error: null },
          tools: [...calls.running].map(([callId, name]) => ({ callId: CallId.make(callId), name })),
          ...(state.isShownSummingUp ? { isSummingUp: true } : {}),
          ...(isStarting(state) ? { isStarting: true } : {}),
        });

      case "Wake":
        state.isToWake = false;
        return yield* lifecycle.wake;

      case "Started":
        state.program = step.run;
        yield* state.toldOf === state.offered ? Effect.void : step.run.change;
        return yield* lifecycle.look;

      case "Prepared":
        state.preparing = undefined;
        show();
        return yield* step.run !== state.program
          ? Effect.void
          : Result.match(step.how, {
              onSuccess: () => lifecycle.look,
              onFailure: (why) => lifecycle.troubled(step.run, why),
            });

      case "Unreached":
        state.program = { _tag: "None" };
        return yield* sync.failAll(failedBy(step.why));

      case "Happened": {
        const next = yield* sync.happened(step.event);
        if (next === "look") {
          return yield* lifecycle.look;
        }
        if (next === "lookAndLater") {
          yield* lifecycle.look;
          yield* later({ _tag: "Look" }, SOON);
        }
        return undefined;
      }

      case "Asked":
        calls.add(step.ask);
        return yield* lifecycle.look;

      case "Dropped":
        yield* calls.drop(step.ask);
        return yield* lifecycle.look;

      case "Answered":
        return yield* sync.answered(step.callId, step.answered);

      case "Stop":
        yield* lifecycle.stop;
        return Deferred.doneUnsafe(step.done, Effect.void);

      case "StopLate":
        if (state.isStopping && state.isAtWork) {
          yield* calls.clear;
          yield* sync.record([{ _tag: "Ended", state: "stopped", failureKind: "cancelled" }]);
          // What it still does is not this session's any more.
          yield* breakWith("stop", new Error("OpenCode does not stop"));
        }
        return undefined;
    }
  });

  const has = new Set(messages.map((message) => message.id));
  let held: ReadonlyArray<string> = unsure.items;
  if (state.there !== undefined && unsure.items.length + unsure.messages.length > 0) {
    const session = state.there;
    const opened = yield* Effect.result(lifecycle.start);
    if (Result.isSuccess(opened)) {
      const run = opened.success;
      const found = yield* Effect.result(run.server.api.messagesSince(session, state.settled));
      if (Result.isSuccess(found)) {
        state.program = run;
        state.news = found.success;
        const names = new Set(namesIn(state.news));
        held = unsure.items.filter((one) => names.has(one));
      } else if (isGone(found.failure)) {
        yield* rows.forget;
        return yield* new SessionLost({});
      } else {
        return yield* new EngineFailed({ operation: "open", cause: found.failure });
      }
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
  // Closed after this: whatever runs knows by then that it is no stop. OpenCode goes on, and its calls wait.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      state.isOver = true;
    }),
  );

  const goOn = Effect.gen(function* () {
    state.isOurs = true;
    state.isAtWork = true;
    yield* Latch.close(idle);
    tell({ _tag: "Look" });
    return true;
  });

  const engineSession: EngineSession = {
    held: new Set([...unsure.messages.filter((one) => has.has(one)), ...held]),
    configure: Effect.fnUntraced(function* (given: SessionSettings) {
      const wanted = Struct.omit(given, ["managesRetries"]);
      if (state.settings !== undefined && Equal.equals(state.settings, wanted)) {
        return "now";
      }
      const keeper = yield* keeperOf(wanted);
      if (state.settings !== undefined && (state.isAtWork || state.waiting.length + state.sent.size > 0)) {
        return "later";
      }
      if (keeper !== state.harness) {
        if (state.there !== undefined) {
          return "later";
        }
        yield* rows.livesIn(keeper);
        state.harness = keeper;
        state.program = { _tag: "None" };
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
      if (state.program._tag === "Running") {
        yield* state.program.change;
      }
    }),
    submit: Effect.fnUntraced(function* (message: Parameters<EngineSession["submit"]>[0]) {
      const one: KeptMessage = {
        id: message.id,
        there: `msg_${(yield* random.uuidV4()).replaceAll("-", "")}`,
        content: {
          text: message.text,
          files: message.images.map(({ mimeType, bytes }, index) => ({
            uri: `data:${mimeType};base64,${Base64.encode(bytes)}`,
            name: `image-${index + 1}`,
          })),
        },
      };
      if (!(yield* rows.keep(one))) {
        return;
      }
      state.messageIds.set(one.there, one.id);
      const heard = Deferred.makeUnsafe<void>();
      state.reached.set(one.id, heard);
      state.waiting = [...state.waiting, one];
      yield* Latch.close(idle);
      tell({ _tag: "Look" });
      if (state.isAtWork) {
        // A call that ends now is followed by the message, and not by an answer without it.
        yield* orBroken(Effect.timeoutOption(Deferred.await(heard), TIME_TO_HEAR));
      }
    }),
    settled: orBroken(Latch.await(idle)),
    stop: Effect.gen(function* () {
      const done = yield* Deferred.make<void>();
      tell({ _tag: "Stop", done });
      yield* orBroken(Effect.andThen(Deferred.await(done), Latch.await(idle)));
    }),
    callsEnd: orBroken(calls.end),
    /** It has gone on without Loft, and may have ended. A call that Loft has answered, and OpenCode not, says otherwise. */
    carryOn: Effect.gen(function* () {
      if (state.isOurs || state.there === undefined || state.program._tag !== "Running" || calls.hasLeft()) {
        return false;
      }
      // Asked before they are read: it may end in between.
      const session = state.there;
      const { api } = state.program.server;
      const isSo = yield* api.active.pipe(
        Effect.flatMap((all) =>
          all.has(session)
            ? Effect.succeed(true)
            : Effect.map(api.messagesSince(session, state.settled), (found) =>
                found.some(({ type }) => type === "idle"),
              ),
        ),
        Effect.orElseSucceed(() => false),
      );
      return isSo ? yield* goOn : false;
    }),
    finish: Effect.fnUntraced(function* (results: ReadonlyArray<LateResult>) {
      if (state.isOurs || state.there === undefined || state.program._tag !== "Running") {
        return false;
      }
      const run = state.program;
      const active = yield* Effect.orElseSucceed(run.server.api.active, () => new Set<string>());
      if (!active.has(state.there) || results.some(({ callId }) => calls.leftBy(callId) === undefined)) {
        return false;
      }
      yield* Effect.catchTag(
        sync.record(results.map(resultItem)),
        "LeaseLost",
        (cause) => new EngineFailed({ operation: "finish", cause }),
      );
      for (const result of results) {
        const request = calls.leftBy(result.callId);
        yield* request === undefined ? Effect.void : run.answerLate(request, result);
      }
      return yield* goOn;
    }),
  };

  return engineSession;
});
