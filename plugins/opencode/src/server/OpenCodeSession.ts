import { throughOutages } from "@loft/database/statements";
import { CallId } from "@loft/domain/CallId";
import { factsOf } from "@loft/domain/ToolFacts";
import { EngineFailed, SessionLost } from "@loft/engine/Engine";
import type { EngineEvent, EngineSession, LateResult, OpenOptions, SessionSettings } from "@loft/engine/Engine";
import type { Answered } from "@loft/engine/Tool";
import { makeHarnessCalls } from "@loft/plugin/server/HarnessCalls";
import type { Ask } from "@loft/plugin/server/HarnessCalls";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Struct from "effect/Struct";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64 from "effect/encoding/Base64";

import { Unreached } from "./HostServers.ts";
import { makeSessionRows } from "./SessionRows.ts";
import type { KeptMessage } from "./SessionRows.ts";
import { ApiFailed, isAway, isGone } from "./api.ts";
import type { Event, Message } from "./api.ts";
import { failureOf } from "./failures.ts";
import { callsOver, namesIn, readMessages, resultName, runningIn } from "./messages.ts";
import type { TurnEnd } from "./messages.ts";
import type { OpenRun, Run } from "./run.ts";

/** How long OpenCode gets to end what a person stops. */
const TIME_TO_STOP = "10 seconds";
/** It hears of a message. */
const TIME_TO_HEAR = "5 seconds";
/** So many times it tries a service that does not answer, and nobody waits any more. */
const MOST_TRIES = 5;
/** Nor for one that says itself that it takes longer, in milliseconds. */
const LONGEST_WAIT = 60_000;
/** For so long a host may be away while the agent works, in milliseconds. */
const LONGEST_AWAY = 60_000;
/** Some of what happens is told a moment before it is in the messages. */
const SOON = "200 millis";
const AWAY = "2 seconds";

type Ended = Extract<EngineEvent, { readonly _tag: "Ended" }>;
/** Why Loft ends a turn that would go on, and what it came to. */
type Ending = Omit<Ended, "used">;

type Step =
  | { readonly _tag: "Look" }
  | { readonly _tag: "Show" }
  | { readonly _tag: "Wake" }
  | { readonly _tag: "Started"; readonly run: Run }
  | { readonly _tag: "Unreached"; readonly why: Unreached }
  | { readonly _tag: "Prepared"; readonly run: Run; readonly how: Result.Result<void, ApiFailed | Unreached> }
  | { readonly _tag: "Happened"; readonly event: Event | undefined }
  | { readonly _tag: "Asked"; readonly ask: Ask }
  | { readonly _tag: "Dropped"; readonly ask: Ask }
  | { readonly _tag: "Answered"; readonly callId: string; readonly answered: Answered }
  | { readonly _tag: "Stop"; readonly done: Deferred.Deferred<void> }
  | { readonly _tag: "StopLate" };

type Program = { readonly _tag: "None" } | { readonly _tag: "Starting"; readonly fiber: Fiber.Fiber<void> } | Run;

interface SessionOptions extends OpenOptions {
  /** The account that offers the model; nothing if none does. */
  readonly keeperOf: (settings: SessionSettings) => Effect.Effect<string | undefined>;
  readonly openRun: OpenRun;
}

/** What nobody could give the agent before is part of what it is given now. */
const joined = (seed: string | undefined, messages: ReadonlyArray<KeptMessage>) => ({
  text: [...(seed === undefined ? [] : [seed]), ...messages.map(({ content }) => content.text)].join("\n\n"),
  files: messages.flatMap(({ content }) => content.files.map((file) => ({ ...file }))),
});

const failedBy = ({ reason }: Unreached): Ending => ({
  _tag: "Ended",
  state: "failed",
  reason,
  failureKind: "transient",
  isUnable: true,
});

const resultItem = ({ callId, name, output, isError }: LateResult): EngineEvent => ({
  _tag: "Item",
  nativeId: resultName(callId),
  content: { _tag: "ToolResult", callId, name, text: output.text, ...factsOf(output), isError },
});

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

  let harness = kept.harness ?? undefined;
  let there = kept.there ?? undefined;
  let seed = kept.seed ?? undefined;
  let settled = kept.settled ?? undefined;
  let settings: SessionSettings | undefined;
  let offered = toolsets;
  let toldOf = toolsets;
  let program: Program = { _tag: "None" };
  /** Gets it ready for the next turn, beside all else that happens: a slow host needs minutes for that. */
  let preparing: Fiber.Fiber<void> | undefined;
  const isStarting = () => program._tag === "Starting" || preparing !== undefined;
  /** Whether what goes on there is Loft's. After a restart of Loft that is so once Loft goes on with it. */
  let isOurs = there === undefined;
  /** Whether the agent has read a message, and the end of that turn is not told. */
  let isAtWork = false;
  let isStopping = false;
  let isOver = false;
  let ending: Ending | undefined;
  /** What the turn is to end as, once no call runs, and the call behind which that is so. */
  let outcome: Ending | undefined;
  let last: string | undefined;
  let awaySince: number | undefined;
  /** Answers with calls in this turn. */
  const rounds = new Set<string>();
  /** What Loft was told of this session in this process, by name. */
  const told = new Set<string>();
  const measured = new Set<string>();
  /** The answer that comes in. */
  let partial = { of: "", text: "", thinking: "" };
  /** What came after the last end. */
  let news: ReadonlyArray<Message> = [];
  /** Its agent does nothing else meanwhile. */
  const isSummingUp = () =>
    news.some((message) => message.type === "compaction" && "status" in message && message.status === "running");
  let isShownSummingUp = false;

  const messages = yield* rows.messages;
  /** Loft's names of messages, by those that OpenCode has for them. */
  const messageIds = new Map(messages.map((message) => [message.there, message.id]));
  const unread = (hasFailed: boolean): ReadonlyArray<KeptMessage> =>
    messages.flatMap(({ id: name, there: name_, content, ...message }) =>
      content === null || message.hasFailed !== hasFailed ? [] : [{ id: name, there: name_, content }],
    );
  /** Loft has handed them over, and counts on it that the agent gets them. */
  let waiting = unread(false);
  /** Those whose turn failed before anybody could give them to the agent. It gets them with the next one. */
  let unsent = unread(true);
  /** OpenCode has them, and the agent has not read them. By OpenCode's names. */
  const sent = new Map<string, KeptMessage>();
  let isToWake = false;
  const reached = new Map<string, Deferred.Deferred<void>>();

  const steps = yield* Queue.unbounded<Step>();
  const tell = (step: Step): void => {
    Queue.offerUnsafe(steps, step);
  };
  const later = (step: Step, time: typeof SOON | typeof AWAY | typeof TIME_TO_STOP) =>
    Effect.sleep(time).pipe(
      Effect.andThen(
        Effect.sync(() => {
          tell(step);
        }),
      ),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  const idle = yield* Latch.make(waiting.length === 0);
  const broken = yield* Deferred.make<never, EngineFailed>();
  const breakWith = (operation: string, cause: unknown) =>
    Effect.sync(() => {
      isOver = true;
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

  const listed = () => [...tools, ...offered.flatMap((toolset) => (toolset.isDeferred ? [] : toolset.tools))];
  const calls = yield* makeHarnessCalls({
    kept: {
      left: yield* rows.asks,
      ask: (callId, request) => throughOutages(rows.ask(callId, request)),
      answered: (callId) => throughOutages(rows.answered(callId)),
    },
    tools: () => [...tools, ...offered.flatMap((toolset) => toolset.tools)],
    resumes: () => isOver,
    ended: (callId, answered) => {
      tell({ _tag: "Answered", callId, answered });
    },
  });

  const record = Effect.fnUntraced(function* (events: ReadonlyArray<EngineEvent>) {
    const fresh = events.filter((event) => !("nativeId" in event) || !told.has(event.nativeId));
    if (fresh.length === 0) {
      return;
    }
    yield* sink.record(fresh);
    for (const event of fresh) {
      if ("nativeId" in event) {
        told.add(event.nativeId);
      }
      if (event._tag === "Taken") {
        isAtWork = true;
        sent.delete(event.nativeId);
        [seed, unsent] = [undefined, []];
        yield* throughOutages(rows.taken(event.messageId));
      } else if (event._tag === "Item" && event.content._tag === "Assistant") {
        partial = { of: event.nativeId, text: "", thinking: "" };
        if (event.content.toolCalls.length > 0) {
          rounds.add(event.nativeId);
        }
      }
    }
    show();
  });

  const interrupt = (run: Run) =>
    there === undefined ? Effect.void : Effect.ignore(run.server.api.interrupt(there), { log: "Warn" });
  const endBy = (run: Run, why: Ending | undefined) =>
    Effect.suspend(() => {
      if (ending !== undefined || why === undefined) {
        return Effect.void;
      }
      ending = why;
      return interrupt(run);
    });

  const endedAs = (end: TurnEnd, host: string): Ending => {
    // Its model may have been quicker than Loft.
    const own = ending ?? (last === undefined ? undefined : outcome);
    if (own !== undefined) {
      return own;
    }
    if (end.outcome === "succeeded") {
      return { _tag: "Ended", state: "done" };
    }
    return end.outcome === "interrupted" && isStopping
      ? { _tag: "Ended", state: "stopped", failureKind: "cancelled" }
      : { _tag: "Ended", state: "failed", ...failureOf(end.trouble, host, clock.currentTimeMillisUnsafe()) };
  };
  const rest = Effect.suspend(() => {
    if (isAtWork || waiting.length > 0 || sent.size > 0) {
      return Effect.void;
    }
    isStopping = false;
    return Latch.open(idle);
  });
  const turnOver = Effect.suspend(() => {
    isAtWork = false;
    [ending, outcome, last] = [undefined, undefined, undefined];
    rounds.clear();
    show();
    return calls.clear;
  });

  /** Reads what is new, and tells it. */
  const read = Effect.fnUntraced(function* (run: Run) {
    if (there === undefined || settings === undefined) {
      return;
    }
    news = yield* run.server.api.messagesSince(there, settled);
    yield* calls.match(runningIn(news));
    for (;;) {
      const { events, end, works } = readMessages(news, {
        model: settings.model.id,
        messageOf: (one) => messageIds.get(one),
        isHeard: calls.isHeard,
        last,
      });
      yield* record(events);
      for (const [name, work] of works) {
        if (!measured.has(name)) {
          measured.add(name);
          yield* sink.measured(work);
        }
      }
      if (end === undefined) {
        break;
      }
      const { message, used } = end;
      const ended = endedAs(end, run.server.place.environment.name);
      // One that was stopped before the agent had read a word was no turn.
      yield* isAtWork ? record([{ ...ended, ...(used === undefined ? {} : { used }) }]) : Effect.void;
      settled = message;
      yield* throughOutages(rows.settle(message));
      news = news.slice(news.findIndex((one) => one.id === message) + 1);
      yield* turnOver;
    }
    if (isSummingUp() !== isShownSummingUp) {
      show();
    }
    const over = callsOver(news);
    yield* Effect.forEach(over, calls.over, { discard: true });
    if (last !== undefined && over.includes(last)) {
      yield* endBy(run, outcome);
    }
    // They begin once Loft has kept that the agent makes them.
    const isTold = (callId: string) =>
      news.some(
        (message) =>
          told.has(message.id) &&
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
    const before = (yield* api.messagesSince(session, settled)).at(-1);
    if (before !== undefined) {
      settled = before.id;
      yield* throughOutages(rows.settle(before.id));
    }
    yield* calls.clear;
  });

  const give = Effect.fnUntraced(function* (run: Run) {
    if (settings === undefined || waiting.length === 0) {
      return;
    }
    const { api } = run.server;
    if (!isOurs && there !== undefined) {
      yield* leave(run, there);
      isOurs = true;
    }
    const isFirst = !isAtWork && sent.size === 0;
    if (isFirst && !run.isPrepared(settings)) {
      preparing ??= yield* run.prepare(settings).pipe(
        Effect.result,
        Effect.map((how) => {
          tell({ _tag: "Prepared", run, how });
        }),
        Effect.forkIn(scope),
      );
      show();
      return;
    }
    if (there === undefined) {
      there = yield* api.create(run.directory, run.modelOf(settings), "loft");
      yield* throughOutages(rows.named(there));
      yield* run.follow(there);
    } else if (isFirst) {
      yield* api.useModel(there, run.modelOf(settings));
    }
    for (const [index, message] of waiting.entries()) {
      const words = isFirst && index === 0 ? joined(seed, [...unsent, message]) : joined(undefined, [message]);
      yield* api.prompt(there, { id: message.there, ...words });
      sent.set(message.there, message);
      waiting = waiting.filter((one) => one !== message);
      const heard = reached.get(message.id);
      if (heard !== undefined) {
        Deferred.doneUnsafe(heard, Effect.void);
      }
    }
  });

  /** Nobody could give the agent what it was to do. It stays here, and goes with the next message. */
  const failAll = Effect.fnUntraced(function* (why: Ending) {
    if (waiting.length > 0) {
      yield* sink.record([
        ...waiting.map((message): EngineEvent => ({ _tag: "Taken", messageId: message.id, nativeId: message.there })),
        why,
      ]);
      yield* throughOutages(rows.fail(waiting.map((message) => message.id)));
      [unsent, waiting] = [[...unsent, ...waiting], []];
    }
    yield* turnOver;
    yield* rest;
  });

  const start = Effect.gen(function* () {
    if (harness === undefined) {
      return yield* new Unreached({ reason: "The account is gone. Choose another model." });
    }
    const run = yield* openRun({
      harness,
      session: native,
      listed,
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
      happened: (event) => {
        tell({ _tag: "Happened", event });
      },
    });
    if (there !== undefined) {
      yield* run.follow(there);
    }
    return run;
  }).pipe(Scope.provide(scope));

  /** The connection may be cut while the agent works, and it goes on there. If it rests, nothing is worth a wait. */
  const refused = Effect.fnUntraced(function* (run: Run, error: ApiFailed) {
    const now = clock.currentTimeMillisUnsafe();
    awaySince ??= now;
    if (isGone(error)) {
      yield* rows.forget;
    } else if (isAtWork && isAway(error) && now - awaySince < LONGEST_AWAY) {
      return yield* later({ _tag: "Look" }, AWAY);
    } else if (!isAway(error) && waiting.length > 0) {
      const reason = error.cause instanceof Error ? error.cause.message : "It did not say why.";
      return yield* failAll({ _tag: "Ended", state: "failed", reason: `OpenCode did not take it. ${reason}` });
    }
    yield* run.lose;
    return yield* breakWith(error.operation, error);
  });

  const troubled = (run: Run, why: ApiFailed | Unreached) =>
    why._tag === "ApiFailed" ? refused(run, why) : failAll(failedBy(why));
  const look = Effect.gen(function* () {
    if (program._tag === "Running") {
      const run = program;
      yield* Effect.gen(function* () {
        yield* give(run);
        if (isOurs) {
          yield* read(run);
        }
        awaySince = undefined;
      }).pipe(Effect.catchTag("ApiFailed", (why) => refused(run, why)));
      yield* rest;
      if (!isAtWork && sent.size > 0 && !isToWake) {
        isToWake = true;
        yield* later({ _tag: "Wake" }, SOON);
      }
    } else if (program._tag === "None" && settings !== undefined && waiting.length > 0) {
      toldOf = offered;
      const fiber = yield* start.pipe(
        Effect.map((run) => {
          tell({ _tag: "Started", run });
        }),
        Effect.catchTag("Unreached", (why) =>
          Effect.sync(() => {
            tell({ _tag: "Unreached", why });
          }),
        ),
        Effect.tapCause((cause) => breakWith("start", cause)),
        Effect.ignoreCause,
        Effect.forkIn(scope),
      );
      program = { _tag: "Starting", fiber };
      show();
    }
  });

  const giveBack = Effect.fnUntraced(function* (given: ReadonlyArray<string>) {
    if (given.length > 0) {
      yield* sink.record(given.map((messageId): EngineEvent => ({ _tag: "GivenBack", messageId })));
      yield* throughOutages(rows.giveBack(given));
    }
  });
  const stop = Effect.gen(function* () {
    const mine = waiting.map((message) => message.id);
    waiting = [];
    yield* giveBack(mine);
    if (preparing !== undefined) {
      yield* Fiber.interrupt(preparing);
      preparing = undefined;
    }
    show();
    if (program._tag === "Starting") {
      yield* Fiber.interrupt(program.fiber);
      program = { _tag: "None" };
    }
    if (program._tag !== "Running" || there === undefined || (!isAtWork && sent.size === 0)) {
      return yield* rest;
    }
    isStopping = true;
    for (const one of sent.keys()) {
      // One that the agent has read meanwhile is told of with the rest.
      if (Exit.isSuccess(yield* Effect.exit(program.server.api.takeBack(there, one)))) {
        sent.delete(one);
        yield* giveBack([messageIds.get(one) ?? one]);
      }
    }
    yield* interrupt(program);
    yield* later({ _tag: "StopLate" }, TIME_TO_STOP);
    return yield* look;
  });

  /**
   * A message that comes in the moment in which a turn ends stays in OpenCode's inbox, and nobody begins with it. Given
   * once more it changes nothing, but taken back before that it does.
   */
  const wake = Effect.gen(function* () {
    if (program._tag !== "Running" || there === undefined || isAtWork) {
      return;
    }
    const { api } = program.server;
    const session = there;
    const isResting = yield* api.active.pipe(
      Effect.map((all) => !all.has(session)),
      Effect.orElseSucceed(() => false),
    );
    const back: Array<KeptMessage> = [];
    for (const [name, message] of isResting ? sent : []) {
      if (Exit.isSuccess(yield* Effect.exit(api.takeBack(session, name)))) {
        sent.delete(name);
        back.push(message);
      }
    }
    waiting = [...back, ...waiting];
    yield* look;
  });

  const happened = Effect.fnUntraced(function* (event: Event | undefined) {
    if (event === undefined) {
      return yield* look;
    }
    const { type, data = {} } = event;
    if (type === "session.text.delta" || type === "session.reasoning.delta") {
      const { assistantMessageID: of = "", delta } = data;
      if (typeof delta !== "string" || told.has(of) || !isOurs) {
        return undefined;
      }
      const before = partial.of === of ? partial : { of, text: "", thinking: "" };
      partial =
        type === "session.text.delta"
          ? { ...before, text: before.text + delta }
          : { ...before, thinking: before.thinking + delta };
      return show();
    }
    if (program._tag !== "Running") {
      return undefined;
    }
    if (type === "session.retry.scheduled" && isOurs) {
      const now = clock.currentTimeMillisUnsafe();
      // It never says that it waits for longer than a quarter of an hour, but the error does.
      const { at = now, attempt = 0, error } = data;
      return attempt >= MOST_TRIES || at - now > LONGEST_WAIT
        ? yield* endBy(program, {
            _tag: "Ended",
            state: "failed",
            ...failureOf(error, program.server.place.environment.name, now),
          })
        : undefined;
    }
    if (last !== undefined && data.id === last && /^session\.tool\.(?:success|failed)$/.test(type)) {
      // It has the answer, and is about to ask its model what comes next.
      yield* endBy(program, outcome);
    }
    if (/^session\.(?:tool\.(?:called|success|failed)|step\.|execution\.|inbox\.delivered|compaction)/.test(type)) {
      yield* look;
      yield* later({ _tag: "Look" }, SOON);
    }
    return undefined;
  });

  const answered = Effect.fnUntraced(function* (callId: string, result: Answered) {
    const name = calls.running.get(callId);
    if (name === undefined) {
      return;
    }
    yield* record([resultItem({ callId: CallId.make(callId), name, ...result })]);
    calls.running.delete(callId);
    show();
    const { maxSteps = null } = settings ?? {};
    if (result.output.endsTurn === true) {
      outcome ??= { _tag: "Ended", state: "done" };
    }
    if (calls.running.size === 0) {
      if (maxSteps !== null && rounds.size >= maxSteps) {
        outcome ??= { _tag: "Ended", state: "failed", reason: "The agent took too many steps." };
      }
      last = outcome === undefined ? undefined : callId;
    }
    calls.answer(callId, result);
  });

  const act = Effect.fnUntraced(function* (step: Step) {
    switch (step._tag) {
      case "Look":
        return yield* look;
      case "Show":
        isToShow = false;
        isShownSummingUp = isSummingUp();
        return yield* sink.live({
          partial:
            partial.text === "" && partial.thinking === ""
              ? null
              : { _tag: "Assistant", ...Struct.omit(partial, ["of"]), toolCalls: [], error: null },
          tools: [...calls.running].map(([callId, name]) => ({ callId: CallId.make(callId), name })),
          ...(isShownSummingUp ? { isSummingUp: true } : {}),
          ...(isStarting() ? { isStarting: true } : {}),
        });
      case "Wake":
        isToWake = false;
        return yield* wake;
      case "Started":
        program = step.run;
        yield* toldOf === offered ? Effect.void : step.run.change;
        return yield* look;
      case "Prepared":
        preparing = undefined;
        show();
        return yield* step.run !== program
          ? Effect.void
          : Result.match(step.how, { onSuccess: () => look, onFailure: (why) => troubled(step.run, why) });
      case "Unreached":
        program = { _tag: "None" };
        return yield* failAll(failedBy(step.why));
      case "Happened":
        return yield* happened(step.event);
      case "Asked":
        calls.add(step.ask);
        return yield* look;
      case "Dropped":
        yield* calls.drop(step.ask);
        return yield* look;
      case "Answered":
        return yield* answered(step.callId, step.answered);
      case "Stop":
        yield* stop;
        return Deferred.doneUnsafe(step.done, Effect.void);
      case "StopLate":
        if (isStopping && isAtWork) {
          yield* calls.clear;
          yield* record([{ _tag: "Ended", state: "stopped", failureKind: "cancelled" }]);
          // What it still does is not this session's any more.
          yield* breakWith("stop", new Error("OpenCode does not stop"));
        }
        return undefined;
    }
  });

  const has = new Set(messages.map((message) => message.id));
  let held: ReadonlyArray<string> = unsure.items;
  if (there !== undefined && unsure.items.length + unsure.messages.length > 0) {
    const session = there;
    const opened = yield* Effect.result(start);
    if (Result.isSuccess(opened)) {
      const run = opened.success;
      const found = yield* Effect.result(run.server.api.messagesSince(session, settled));
      if (Result.isSuccess(found)) {
        program = run;
        news = found.success;
        const names = new Set(namesIn(news));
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
    Effect.tapCause((cause) => (isOver ? Effect.void : breakWith("work", cause))),
    Effect.ignoreCause,
    Effect.forkScoped,
  );
  // Closed after this: whatever runs knows by then that it is no stop. OpenCode goes on, and its calls wait.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      isOver = true;
    }),
  );

  const goOn = Effect.gen(function* () {
    isOurs = true;
    isAtWork = true;
    yield* Latch.close(idle);
    tell({ _tag: "Look" });
    return true;
  });
  const engineSession: EngineSession = {
    held: new Set([...unsure.messages.filter((one) => has.has(one)), ...held]),
    configure: Effect.fnUntraced(function* (given: SessionSettings) {
      const wanted = Struct.omit(given, ["managesRetries"]);
      if (settings !== undefined && Equal.equals(settings, wanted)) {
        return "now";
      }
      const keeper = yield* keeperOf(wanted);
      if (settings !== undefined && (isAtWork || waiting.length + sent.size > 0)) {
        return "later";
      }
      if (keeper !== harness) {
        if (there !== undefined) {
          return "later";
        }
        yield* rows.livesIn(keeper);
        harness = keeper;
        program = { _tag: "None" };
      }
      settings = wanted;
      tell({ _tag: "Look" });
      return "now";
    }),
    offer: Effect.fnUntraced(function* (wanted: OpenOptions["toolsets"]) {
      if (wanted === offered) {
        return;
      }
      offered = wanted;
      if (program._tag === "Running") {
        yield* program.change;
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
      messageIds.set(one.there, one.id);
      const heard = Deferred.makeUnsafe<void>();
      reached.set(one.id, heard);
      waiting = [...waiting, one];
      yield* Latch.close(idle);
      tell({ _tag: "Look" });
      if (isAtWork) {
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
      if (isOurs || there === undefined || program._tag !== "Running" || calls.hasLeft()) {
        return false;
      }
      // Asked before they are read: it may end in between.
      const session = there;
      const { api } = program.server;
      const isSo = yield* api.active.pipe(
        Effect.flatMap((all) =>
          all.has(session)
            ? Effect.succeed(true)
            : Effect.map(api.messagesSince(session, settled), (found) => found.some(({ type }) => type === "idle")),
        ),
        Effect.orElseSucceed(() => false),
      );
      return isSo ? yield* goOn : false;
    }),
    finish: Effect.fnUntraced(function* (results: ReadonlyArray<LateResult>) {
      if (isOurs || there === undefined || program._tag !== "Running") {
        return false;
      }
      const run = program;
      const active = yield* Effect.orElseSucceed(run.server.api.active, () => new Set<string>());
      if (!active.has(there) || results.some(({ callId }) => calls.leftBy(callId) === undefined)) {
        return false;
      }
      yield* Effect.mapError(
        record(results.map(resultItem)),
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
