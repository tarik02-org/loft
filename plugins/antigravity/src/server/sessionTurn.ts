import { throughOutages } from "@loft/database/statements";
import { CallId } from "@loft/domain/CallId";
import type { EngineEvent } from "@loft/engine/Engine";
import type { Answered } from "@loft/engine/Tool";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Result from "effect/Result";

import type { Content } from "./SessionRows.ts";
import { troubleIn } from "./failures.ts";
import { withoutLarge } from "./largeImages.ts";
import type { Run } from "./run.ts";
import {
  EMPTY,
  NOTHING,
  NO_USAGE,
  TIME_TO_HEAR,
  cancel,
  endedAs,
  joined,
  outputIn,
  plus,
  resultEvent,
  since,
} from "./sessionTypes.ts";
import type { Ending, Reply, SessionContext } from "./sessionTypes.ts";
import { OTHER_TOOLS, callName, isOwn, messageName, ownInput, ownName } from "./updates.ts";
import type { Update } from "./updates.ts";

export const makeTurnHandlers = ({ state, rows, sink, scope, clock, idle, calls, tell, show }: SessionContext) => {
  const paid = () => {
    const used =
      state.owed === undefined || state.settings === undefined
        ? {}
        : {
            used: {
              models: { [state.settings.model.id]: state.owed },
              ...(state.context === undefined ? {} : { context: state.context }),
            },
          };
    state.owed = undefined;
    return used;
  };

  /** Tells what the agent has said in this step. */
  const flush = Effect.gen(function* () {
    const { id: step, text, thinking, calls: made } = state.said;
    state.said = EMPTY;
    const name = step ?? (made[0] === undefined ? undefined : callName(made[0].id));

    if (name === undefined || (text === "" && thinking === "" && made.length === 0)) {
      return;
    }

    yield* sink.record([
      {
        _tag: "Item",
        nativeId: name,
        content: {
          _tag: "Assistant",
          text,
          thinking,
          toolCalls: made.map(({ id: callId, name: tool, input }) => ({
            callId: CallId.make(callId),
            name: tool,
            arguments: input,
          })),
          error: null,
          ...(state.isStopping && made.length === 0 ? { stopped: true as const } : {}),
        },
        ...paid(),
      },
    ]);

    for (const one of made) {
      state.told.add(one.id);
    }
    state.rounds += made.length > 0 ? 1 : 0;
    show();
  });

  const recordResult = (callId: string, name: string, result: Answered, isCut = false) =>
    sink.record([resultEvent(callId, name, result, isCut)]);

  /** Runs the calls that Loft was told of, and whose request is here. */
  const beginCalls = Effect.gen(function* () {
    yield* calls.match([...state.open.values()]);
    if (state.said.calls.some((call) => calls.isHeard(call.id))) {
      yield* flush;
    }
    yield* calls.begin((callId) => state.told.has(callId));
  });

  const rest = Effect.suspend(() => {
    if (state.isAtWork || state.waiting.length > 0) {
      return Effect.void;
    }
    state.isStopping = false;
    return Latch.open(idle);
  });

  const turnOver = Effect.suspend(() => {
    state.isAtWork = false;
    state.outcome = undefined;
    state.last = undefined;
    state.isBehind = false;
    state.trouble = undefined;
    state.hasOthers = false;
    state.isToGoOn = false;
    state.said = EMPTY;
    state.rounds = 0;
    state.counted = NOTHING;
    state.open.clear();
    state.told.clear();
    state.resulted.clear();
    state.taken = [];
    state.beside = [];
    show();
    return calls.clear;
  });

  const takeBeside = (): Content => {
    const taking = state.beside;
    state.beside = [];
    return taking;
  };

  /** Asks the agent, which begins a turn or goes on with the one that there is. */
  const send = Effect.fnUntraced(function* (run: Run, blocks: Content) {
    state.prompt += 1;
    const number = state.prompt;
    const heard = Deferred.makeUnsafe<void>();
    state.heardOf = heard;

    yield* run.ask("session/prompt", { sessionId: run.there, prompt: blocks }).pipe(
      Effect.result,
      Effect.map((answer) => {
        Deferred.doneUnsafe(heard, Effect.void);
        tell({ _tag: "Replied", prompt: number, said: answer });
      }),
      Effect.forkIn(scope),
    );

    state.isAtWork = true;
    // It counts from here on.
    state.counted = NOTHING;
    state.askedAt = clock.currentTimeMillisUnsafe();
    show();
  });

  /** Gives the agent all that waits, as one prompt. */
  const give = Effect.fnUntraced(function* (run: Run) {
    const given = state.waiting;
    const isFirst = !state.isAtWork;
    const ids = given.map((message) => message.id);

    yield* throughOutages(rows.send(ids));
    yield* send(run, [
      ...takeBeside(),
      ...(isFirst ? joined(state.seed, [...state.unsent, ...given]) : joined(undefined, given)),
    ]);
    yield* sink.record(
      ids.map((messageId): EngineEvent => ({ _tag: "Taken", messageId, nativeId: messageName(messageId) })),
    );

    if (isFirst) {
      state.seed = undefined;
      state.unsent = [];
    }
    state.waiting = [];
    state.taken = [...state.taken, ...ids];
  });

  /** Nobody could give the agent what it was to do. It stays here, and goes with the next message. */
  const failAll = Effect.fnUntraced(function* (why: Ending) {
    if (state.waiting.length > 0) {
      const ids = state.waiting.map((message) => message.id);
      yield* sink.record([
        ...ids.map((messageId): EngineEvent => ({ _tag: "Taken", messageId, nativeId: messageName(messageId) })),
        why,
      ]);
      yield* throughOutages(rows.fail(ids));
      state.unsent = [...state.unsent, ...state.waiting];
      state.waiting = [];
    }
    yield* turnOver;
    yield* rest;
  });

  const updated = Effect.fnUntraced(function* (update: Update) {
    if (!state.isAtWork) {
      return;
    }

    switch (update.sessionUpdate) {
      case "usage_update": {
        const now = update._meta?.antigravity?.turnUsage;
        state.context = update.used;
        if (now === undefined || state.settings === undefined) {
          return;
        }
        const used = since(state.counted, now);
        state.counted = now;
        state.owed = plus(state.owed ?? NO_USAGE, used);
        yield* sink.measured({
          _tag: "ModelCall",
          model: state.settings.model.id,
          from: state.askedAt,
          to: Math.max(state.askedAt, clock.currentTimeMillisUnsafe()),
          outcome: "said",
          used,
        });
        return;
      }

      case "agent_message_chunk":
      case "agent_thought_chunk": {
        const { content, messageId, sessionUpdate } = update;
        const words = content.text ?? "";
        const wrong = sessionUpdate === "agent_message_chunk" ? troubleIn(words) : undefined;
        if (wrong !== undefined) {
          state.trouble = wrong;
          return;
        }
        if (state.isBehind) {
          return;
        }
        const isNext = state.said.calls.length > 0 || (state.said.text !== "" && state.said.id !== messageId);
        yield* isNext ? flush : Effect.void;
        state.said =
          sessionUpdate === "agent_message_chunk"
            ? { ...state.said, id: messageId ?? state.said.id, text: state.said.text + words }
            : { ...state.said, id: state.said.id ?? messageId, thinking: state.said.thinking + words };
        show();
        return;
      }

      case "tool_call":
      case "tool_call_update": {
        const { toolCallId: callId, name = "", rawInput = {}, status } = update;
        if (state.isBehind) {
          return;
        }
        if (!state.open.has(callId) && update.sessionUpdate === "tool_call") {
          const call = { id: callId, name: ownName(name), input: ownInput(rawInput) };
          state.open.set(callId, call);
          state.said = { ...state.said, calls: [...state.said.calls, call] };
          yield* beginCalls;
        }
        if (status !== "completed" && status !== "failed") {
          return;
        }
        const call = state.open.get(callId);
        state.open.delete(callId);
        const isAnswered = isOwn(name) && state.resulted.has(callId);
        if (call !== undefined && !isAnswered) {
          // Refused, stopped, or one of its own.
          yield* flush;
          yield* recordResult(
            callId,
            call.name,
            { output: { text: state.isStopping ? "" : outputIn(update) }, isError: status === "failed" },
            state.isStopping,
          );
        }
        yield* calls.over(callId);
        if (state.last === callId && state.program._tag === "Running") {
          state.isBehind = true;
          yield* cancel(state.program);
        }
        show();
        return;
      }

      case "user_message_chunk":
        return;
    }
  });

  const answered = Effect.fnUntraced(function* (callId: string, result: Answered) {
    const name = calls.running.get(callId);
    if (name === undefined) {
      return;
    }
    yield* recordResult(callId, name, result);
    state.resulted.add(callId);
    calls.running.delete(callId);
    show();

    const { answered: shown, message } = withoutLarge(name, result);
    state.beside = [...state.beside, ...message];
    const { maxSteps = null } = state.settings ?? {};
    if (result.output.endsTurn === true) {
      state.outcome ??= { _tag: "Ended", state: "done" };
    }
    if (calls.running.size === 0) {
      if (maxSteps !== null && state.rounds >= maxSteps) {
        state.outcome ??= { _tag: "Ended", state: "failed", reason: "The agent took too many steps." };
      }
      if (state.outcome !== undefined || state.hasOthers) {
        state.last = callId;
        state.isToGoOn = state.outcome === undefined;
      } else if ((state.waiting.length > 0 || state.beside.length > 0) && state.program._tag === "Running") {
        // It reads a message with the result of the call that runs. So it has to have it before that.
        const before = state.heardOf;
        yield* state.waiting.length > 0 ? give(state.program) : send(state.program, takeBeside());
        yield* Effect.timeoutOption(Deferred.await(before), TIME_TO_HEAR);
      }
    }
    state.askedAt = clock.currentTimeMillisUnsafe();
    calls.answer(callId, shown);
  });

  const replied = Effect.fnUntraced(function* ({ prompt: number, said: reply }: Reply) {
    if (number !== state.prompt || state.program._tag !== "Running" || !state.isAtWork) {
      return false;
    }
    // A process that is gone says that itself.
    if (Result.isFailure(reply) && reply.failure.code === undefined) {
      return false;
    }
    if (state.isToGoOn && !state.isStopping) {
      state.last = undefined;
      state.isBehind = false;
      state.trouble = undefined;
      state.hasOthers = false;
      state.isToGoOn = false;
      yield* state.waiting.length > 0
        ? give(state.program)
        : send(state.program, [...takeBeside(), { type: "text", text: OTHER_TOOLS }]);
      return false;
    }

    yield* flush;
    for (const [callId, { name }] of state.open) {
      yield* state.resulted.has(callId)
        ? Effect.void
        : recordResult(callId, name, { output: { text: "" }, isError: true }, true);
    }

    const ended = endedAs(state, reply, state.program.host, clock.currentTimeMillisUnsafe());
    yield* sink.record([{ ...ended, ...paid() }]);
    yield* throughOutages(rows.done(state.taken));
    yield* turnOver;
    yield* rest;
    return true;
  });

  return { paid, flush, beginCalls, rest, turnOver, give, failAll, updated, answered, replied };
};

export type TurnHandlers = ReturnType<typeof makeTurnHandlers>;
