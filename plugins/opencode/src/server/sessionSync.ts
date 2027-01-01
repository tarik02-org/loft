import { throughOutages } from "@loft/database/statements";
import { CallId } from "@loft/domain/CallId";
import type { EngineEvent } from "@loft/engine/Engine";
import type { Answered } from "@loft/engine/Tool";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Schedule from "effect/Schedule";

import { ApiFailed } from "./api.ts";
import type { Event } from "./api.ts";
import { failureOf } from "./failures.ts";
import { callsOver, readMessages, runningIn } from "./messages.ts";
import type { Run } from "./run.ts";
import {
  LONGEST_WAIT,
  MOST_TRIES,
  SOON,
  TIME_TO_STOP,
  endedAs,
  isSummingUp,
  joined,
  resultItem,
} from "./sessionTypes.ts";
import type { Ending, SessionContext } from "./sessionTypes.ts";

export const makeSyncHandlers = ({
  state,
  rows,
  sink,
  scope,
  clock,
  idle,
  calls,
  tell,
  later,
  show,
}: SessionContext) => {
  const record = Effect.fnUntraced(function* (events: ReadonlyArray<EngineEvent>) {
    const fresh = events.filter((event) => !("nativeId" in event) || !state.told.has(event.nativeId));
    if (fresh.length === 0) {
      return;
    }

    yield* sink.record(fresh);
    for (const event of fresh) {
      if ("nativeId" in event) {
        state.told.add(event.nativeId);
      }
      if (event._tag === "Taken") {
        state.isAtWork = true;
        state.sent.delete(event.nativeId);
        state.seed = undefined;
        state.unsent = [];
        yield* throughOutages(rows.taken(event.messageId));
      } else if (event._tag === "Item" && event.content._tag === "Assistant") {
        state.partial = { of: event.nativeId, text: "", thinking: "" };
        if (event.content.toolCalls.length > 0) {
          state.rounds.add(event.nativeId);
        }
      }
    }
    show();
  });

  const interrupt = (run: Run) =>
    state.there === undefined ? Effect.void : Effect.ignore(run.server.api.interrupt(state.there), { log: "Warn" });

  const endBy = (run: Run, why: Ending | undefined) =>
    Effect.suspend(() => {
      if (state.ending !== undefined || why === undefined) {
        return Effect.void;
      }
      state.ending = why;
      return interrupt(run);
    });

  const rest = Effect.suspend(() => {
    if (state.isAtWork || state.waiting.length > 0 || state.sent.size > 0) {
      return Effect.void;
    }
    state.isStopping = false;
    return Latch.open(idle);
  });

  const turnOver = Effect.suspend(() => {
    state.isAtWork = false;
    state.ending = undefined;
    state.outcome = undefined;
    state.last = undefined;
    state.rounds.clear();
    show();
    return calls.clear;
  });

  /** Reads what is new, and tells it. */
  const read = Effect.fnUntraced(function* (run: Run) {
    if (state.there === undefined || state.settings === undefined) {
      return;
    }

    state.news = yield* run.server.api.messagesSince(state.there, state.settled);
    yield* calls.match(runningIn(state.news));

    for (;;) {
      const { events, end, works } = readMessages(state.news, {
        model: state.settings.model.id,
        messageOf: (one) => state.messageIds.get(one),
        isHeard: calls.isHeard,
        last: state.last,
      });
      yield* record(events);

      for (const [name, work] of works) {
        if (!state.measured.has(name)) {
          state.measured.add(name);
          yield* sink.measured(work);
        }
      }

      if (end === undefined) {
        break;
      }

      const { message, used } = end;
      const ended = endedAs(state, end, run.server.place.environment.name, clock.currentTimeMillisUnsafe());
      // One that was stopped before the agent had read a word was no turn.
      yield* state.isAtWork ? record([{ ...ended, ...(used === undefined ? {} : { used }) }]) : Effect.void;
      state.settled = message;
      yield* throughOutages(rows.settle(message));
      state.news = state.news.slice(state.news.findIndex((one) => one.id === message) + 1);
      yield* turnOver;
    }

    if (isSummingUp(state.news) !== state.isShownSummingUp) {
      show();
    }

    const over = callsOver(state.news);
    yield* Effect.forEach(over, calls.over, { discard: true });
    if (state.last !== undefined && over.includes(state.last)) {
      yield* endBy(run, state.outcome);
    }

    // They begin once Loft has kept that the agent makes them.
    const isTold = (callId: string) =>
      state.news.some(
        (message) =>
          state.told.has(message.id) &&
          "content" in message &&
          message.content.some((part) => part.type === "tool" && "id" in part && part.id === callId),
      );
    yield* calls.begin(isTold);
    if (calls.isWaiting()) {
      yield* later({ _tag: "Look" }, SOON);
    }
  });

  /** What went on there without Loft is not gone on with: Loft has told the agent, or will. */
  const leave = Effect.fnUntraced(function* (run: Run, session: string) {
    const { api } = run.server;
    if ((yield* api.active).has(session)) {
      yield* api.interrupt(session);
      yield* api.active.pipe(
        Effect.repeat({ until: (all) => !all.has(session), schedule: Schedule.spaced(SOON) }),
        Effect.timeoutOrElse({
          duration: TIME_TO_STOP,
          orElse: () => Effect.fail(new ApiFailed({ operation: "stop", cause: new Error("It does not stop") })),
        }),
      );
    }

    const before = (yield* api.messagesSince(session, state.settled)).at(-1);
    if (before !== undefined) {
      state.settled = before.id;
      yield* throughOutages(rows.settle(before.id));
    }
    yield* calls.clear;
  });

  const give = Effect.fnUntraced(function* (run: Run) {
    if (state.settings === undefined || state.waiting.length === 0) {
      return;
    }

    const { api } = run.server;
    if (!state.isOurs && state.there !== undefined) {
      yield* leave(run, state.there);
      state.isOurs = true;
    }

    const isFirst = !state.isAtWork && state.sent.size === 0;
    if (isFirst && !run.isPrepared(state.settings)) {
      state.preparing ??= yield* run.prepare(state.settings).pipe(
        Effect.result,
        Effect.map((how) => {
          tell({ _tag: "Prepared", run, how });
        }),
        Effect.forkIn(scope),
      );
      show();
      return;
    }

    if (state.there === undefined) {
      state.there = yield* api.create(run.directory, run.modelOf(state.settings), "loft");
      yield* throughOutages(rows.named(state.there));
      yield* run.follow(state.there);
    } else if (isFirst) {
      yield* api.useModel(state.there, run.modelOf(state.settings));
    }

    for (const [index, message] of state.waiting.entries()) {
      const words =
        isFirst && index === 0 ? joined(state.seed, [...state.unsent, message]) : joined(undefined, [message]);
      yield* api.prompt(state.there, { id: message.there, ...words });
      state.sent.set(message.there, message);
      state.waiting = state.waiting.filter((one) => one !== message);
      const heard = state.reached.get(message.id);
      if (heard !== undefined) {
        Deferred.doneUnsafe(heard, Effect.void);
      }
    }
  });

  /** Nobody could give the agent what it was to do. It stays here, and goes with the next message. */
  const failAll = Effect.fnUntraced(function* (why: Ending) {
    if (state.waiting.length > 0) {
      yield* sink.record([
        ...state.waiting.map((message): EngineEvent => ({
          _tag: "Taken",
          messageId: message.id,
          nativeId: message.there,
        })),
        why,
      ]);
      yield* throughOutages(rows.fail(state.waiting.map((message) => message.id)));
      state.unsent = [...state.unsent, ...state.waiting];
      state.waiting = [];
    }
    yield* turnOver;
    yield* rest;
  });

  const happened = Effect.fnUntraced(function* (event: Event | undefined) {
    if (event === undefined) {
      return "look" as const;
    }

    const { type, data = {} } = event;
    if (type === "session.text.delta" || type === "session.reasoning.delta") {
      const { assistantMessageID: of = "", delta } = data;
      if (typeof delta !== "string" || state.told.has(of) || !state.isOurs) {
        return "none" as const;
      }
      const before = state.partial.of === of ? state.partial : { of, text: "", thinking: "" };
      state.partial =
        type === "session.text.delta"
          ? { ...before, text: before.text + delta }
          : { ...before, thinking: before.thinking + delta };
      show();
      return "none" as const;
    }

    if (state.program._tag !== "Running") {
      return "none" as const;
    }

    if (type === "session.retry.scheduled" && state.isOurs) {
      const now = clock.currentTimeMillisUnsafe();
      // It never says that it waits for longer than a quarter of an hour, but the error does.
      const { at = now, attempt = 0, error } = data;
      if (attempt >= MOST_TRIES || at - now > LONGEST_WAIT) {
        yield* endBy(state.program, {
          _tag: "Ended",
          state: "failed",
          ...failureOf(error, state.program.server.place.environment.name, now),
        });
      }
      return "none" as const;
    }

    if (state.last !== undefined && data.id === state.last && /^session\.tool\.(?:success|failed)$/.test(type)) {
      // It has the answer, and is about to ask its model what comes next.
      yield* endBy(state.program, state.outcome);
    }

    if (/^session\.(?:tool\.(?:called|success|failed)|step\.|execution\.|inbox\.delivered|compaction)/.test(type)) {
      return "lookAndLater" as const;
    }

    return "none" as const;
  });

  const answered = Effect.fnUntraced(function* (callId: string, result: Answered) {
    const name = calls.running.get(callId);
    if (name === undefined) {
      return;
    }

    yield* record([resultItem({ callId: CallId.make(callId), name, ...result })]);
    calls.running.delete(callId);
    show();

    const { maxSteps = null } = state.settings ?? {};
    if (result.output.endsTurn === true) {
      state.outcome ??= { _tag: "Ended", state: "done" };
    }
    if (calls.running.size === 0) {
      if (maxSteps !== null && state.rounds.size >= maxSteps) {
        state.outcome ??= { _tag: "Ended", state: "failed", reason: "The agent took too many steps." };
      }
      state.last = state.outcome === undefined ? undefined : callId;
    }

    calls.answer(callId, result);
  });

  return { record, interrupt, rest, turnOver, read, give, failAll, happened, answered };
};

export type SyncHandlers = ReturnType<typeof makeSyncHandlers>;
