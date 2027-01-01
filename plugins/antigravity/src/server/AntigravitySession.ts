import { throughOutages } from "@loft/database/statements";
import { CallId } from "@loft/domain/CallId";
import type { Usage } from "@loft/domain/Engine";
import type * as Thread from "@loft/domain/Thread";
import { factsOf } from "@loft/domain/ToolFacts";
import { EngineFailed, SessionLost } from "@loft/engine/Engine";
import type { EngineEvent, EngineSession, OpenOptions, SessionSettings } from "@loft/engine/Engine";
import type { Answered } from "@loft/engine/Tool";
import { makeHarnessCalls } from "@loft/plugin/server/HarnessCalls";
import type { Ask, RunningCall } from "@loft/plugin/server/HarnessCalls";
import { withoutTools } from "@loft/plugin/server/toolsInTime";
import * as JsonText from "@loft/utils/JsonText";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Struct from "effect/Struct";

import { Unreached } from "./AcpProgram.ts";
import type { AcpFailed } from "./AcpProgram.ts";
import { makeSessionRows } from "./SessionRows.ts";
import type { Content, KeptMessage } from "./SessionRows.ts";
import { failureOf, troubleIn } from "./failures.ts";
import { imageBlock, withoutLarge } from "./largeImages.ts";
import { makeLongAnswers } from "./longAnswers.ts";
import type { ConversationGone, OpenRun, Run } from "./run.ts";
import { callName, isOwn, messageName, namesIn, OTHER_TOOLS, ownInput, ownName, resultName } from "./updates.ts";
import type { CallUpdate, TurnUsage, Update } from "./updates.ts";

/** How long it gets to end what a person stops. */
const TIME_TO_STOP = "10 seconds";
/** It hears of a message. */
const TIME_TO_HEAR = "5 seconds";

type Ended = Extract<EngineEvent, { readonly _tag: "Ended" }>;
/** Why Loft ends a turn that would go on, and what it came to. */
type Ending = Omit<Ended, "used">;

/** What a prompt came to. It is answered as the turn ends, or as the next prompt comes into the same turn. */
interface Reply {
  readonly prompt: number;
  readonly said: Result.Result<unknown, AcpFailed>;
}

type Step =
  | { readonly _tag: "Look" }
  | { readonly _tag: "Show" }
  | { readonly _tag: "Started"; readonly run: Run; readonly scope: Scope.Closeable }
  | { readonly _tag: "Unreached"; readonly why: Unreached | ConversationGone }
  | {
      readonly _tag: "Equipped";
      readonly run: Run;
      readonly of: OpenOptions["toolsets"];
      readonly hasTools: boolean;
    }
  | { readonly _tag: "Gone"; readonly run: Run; readonly said: string }
  | { readonly _tag: "Updated"; readonly update: Update }
  | ({ readonly _tag: "Replied" } & Reply)
  | { readonly _tag: "Asked"; readonly ask: Ask }
  | { readonly _tag: "Dropped"; readonly ask: Ask }
  | { readonly _tag: "Answered"; readonly callId: string; readonly answered: Answered }
  | { readonly _tag: "Stop"; readonly done: Deferred.Deferred<void> }
  | { readonly _tag: "StopLate"; readonly prompt: number };

type Program = { readonly _tag: "None" } | { readonly _tag: "Starting"; readonly fiber: Fiber.Fiber<void> } | Run;

interface SessionOptions extends OpenOptions {
  /** The account that offers the model; nothing if none does. */
  readonly keeperOf: (settings: SessionSettings) => Effect.Effect<string | undefined>;
  readonly openRun: OpenRun;
}

const decodeReply = Schema.decodeUnknownOption(Schema.Struct({ stopReason: Schema.String }));

const NOTHING: TurnUsage = { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cachedWriteTokens: 0 };
const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: null };
/** What came since: it counts all of a turn. */
const since = (before: TurnUsage, now: TurnUsage): Usage => ({
  input: now.inputTokens - before.inputTokens,
  output: now.outputTokens - before.outputTokens,
  cacheRead: now.cachedReadTokens - before.cachedReadTokens,
  cacheWrite: now.cachedWriteTokens - before.cachedWriteTokens,
  cost: null,
});
const plus = (one: Usage, other: Usage): Usage => ({
  input: one.input + other.input,
  output: one.output + other.output,
  cacheRead: one.cacheRead + other.cacheRead,
  cacheWrite: one.cacheWrite + other.cacheWrite,
  cost: null,
});

const EMPTY = { id: undefined, text: "", thinking: "", calls: [] };
/** What the agent says in one step, until Loft is told of it. */
interface Said {
  /** That of its text. */
  readonly id: string | undefined;
  readonly text: string;
  readonly thinking: string;
  readonly calls: ReadonlyArray<RunningCall & { readonly input: Thread.ToolCall["arguments"] }>;
}

/** It takes what begins with a slash for a command of its own, but not with a character before it that nobody sees. */
const plain = (text: string): string => (/^\s*\//.test(text) ? `\u200B${text}` : text);
const textIn = (content: Content): string =>
  content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
/** What nobody could give the agent before is part of what it is given now. */
const joined = (seed: string | undefined, messages: ReadonlyArray<KeptMessage>): Content => {
  const [first, ...others] = [
    ...(seed === undefined ? [] : [{ type: "text" as const, text: seed }]),
    ...messages.flatMap(({ content }) => content),
  ];
  return first === undefined ? [] : [first.type === "text" ? { ...first, text: plain(first.text) } : first, ...others];
};

const outputIn = ({ rawOutput }: CallUpdate): string =>
  rawOutput === undefined || rawOutput === null
    ? ""
    : typeof rawOutput === "string"
      ? rawOutput
      : JsonText.of(rawOutput);

const cancel = (run: Run) => run.tell("session/cancel", { sessionId: run.there });
const failed = (reason: string): Ending => ({ _tag: "Ended", state: "failed", reason });
const failedBy = ({ reason }: Unreached): Ending => ({
  _tag: "Ended",
  state: "failed",
  reason,
  failureKind: "transient",
  isUnable: true,
});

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

  let harness = kept.harness ?? undefined;
  let there = kept.there ?? undefined;
  let seed = kept.seed ?? undefined;
  let settings: SessionSettings | undefined;
  let offered = toolsets;
  let program: Program = { _tag: "None" };
  let runScope: Scope.Closeable | undefined;
  /** What the process was started with. */
  let instructed: string | undefined;
  let toldOf = toolsets;
  /** Whether its agent has the tools that there are now. Before that no turn begins, as it would have none in all of it. */
  let equipped: "no" | "soon" | "yes" = "no";
  /** One that never got them was closed for that, and this is the next. */
  let isSecond = false;
  const isStarting = () => waiting.length > 0 && !isAtWork && (program._tag !== "Running" || equipped !== "yes");

  /** The last prompt, by its number, and whether its turn goes on. */
  let prompt = 0;
  let isAtWork = false;
  let isStopping = false;
  let isOver = false;
  /** Done once the last prompt is answered. */
  let heardOf = Deferred.makeUnsafe<void>();
  /** What the turn is to end as, once no call runs, and the call behind which that is so. */
  let outcome: Ending | undefined;
  let last: string | undefined;
  /** That call is over: what the model still says is of no use. */
  let isBehind = false;
  /** There are other tools than the agent knows in this turn, and whether it is stopped to go on with them. */
  let [hasOthers, isToGoOn] = [false, false];
  let trouble: string | undefined;
  let rounds = 0;
  let said: Said = EMPTY;
  /** Calls of this turn that are not over. */
  const open = new Map<string, Said["calls"][number]>();
  /** Those that Loft was told of, and those of them whose result it was told of. */
  const [told, resulted] = [new Set<string>(), new Set<string>()];
  let counted = NOTHING;
  /** Tokens that Loft is not told of yet. */
  let owed: Usage | undefined;
  let context: number | undefined;
  let askedAt = 0;

  const messages = yield* rows.messages;
  const has = new Set(messages.map((message) => message.id));
  const unread = (hasFailed: boolean) =>
    messages.flatMap(({ content, ...message }) =>
      content === null || message.hasFailed !== hasFailed ? [] : [{ ...message, content }],
    );
  /** Loft has handed them over, and counts on it that the agent gets them. */
  let waiting: ReadonlyArray<KeptMessage & { readonly isSent?: boolean }> = unread(false);
  /** Those whose turn failed before anybody could give them to the agent. It gets them with the next one. */
  let unsent: ReadonlyArray<KeptMessage> = unread(true);
  /** Those of this turn. */
  let taken: ReadonlyArray<string> = [];

  const steps = yield* Queue.unbounded<Step>();
  const tell = (step: Step): void => {
    Queue.offerUnsafe(steps, step);
  };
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

  const long = makeLongAnswers();
  const listed = () => [
    ...tools,
    long.tool,
    ...offered.flatMap((toolset) => (toolset.isDeferred ? [] : toolset.tools)),
  ];
  const calls = yield* makeHarnessCalls({
    tools: () => [...tools, long.tool, ...offered.flatMap((toolset) => toolset.tools)],
    resumes: () => isOver,
    ended: (callId, answered) => {
      tell({ _tag: "Answered", callId, answered });
    },
  });

  const paid = () => {
    const used =
      owed === undefined || settings === undefined
        ? {}
        : { used: { models: { [settings.model.id]: owed }, ...(context === undefined ? {} : { context }) } };
    owed = undefined;
    return used;
  };
  /** Tells what the agent has said in this step. */
  const flush = Effect.gen(function* () {
    const { id: step, text, thinking, calls: made } = said;
    said = EMPTY;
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
          ...(isStopping && made.length === 0 ? { stopped: true as const } : {}),
        },
        ...paid(),
      },
    ]);
    for (const one of made) {
      told.add(one.id);
    }
    rounds += made.length > 0 ? 1 : 0;
    show();
  });
  const recordResult = (callId: string, name: string, { output, isError }: Answered, isCut = false) =>
    sink.record([
      {
        _tag: "Item",
        nativeId: resultName(callId),
        content: {
          _tag: "ToolResult",
          callId: CallId.make(callId),
          name,
          text: output.text,
          ...factsOf(output),
          isError,
          ...(isCut ? { stopped: true as const } : {}),
        },
      },
    ]);
  /** Runs the calls that Loft was told of, and whose request is here. */
  const beginCalls = Effect.gen(function* () {
    yield* calls.match([...open.values()]);
    if (said.calls.some((call) => calls.isHeard(call.id))) {
      yield* flush;
    }
    yield* calls.begin((callId) => told.has(callId));
  });

  const closeRun = Effect.suspend(() => {
    const before = runScope;
    runScope = undefined;
    program = { _tag: "None" };
    equipped = "no";
    return before === undefined ? Effect.void : Scope.close(before, Exit.void);
  });
  const rest = Effect.suspend(() => {
    if (isAtWork || waiting.length > 0) {
      return Effect.void;
    }
    isStopping = false;
    return Latch.open(idle);
  });
  const turnOver = Effect.suspend(() => {
    isAtWork = false;
    [outcome, last, isBehind, trouble] = [undefined, undefined, false, undefined];
    [hasOthers, isToGoOn] = [false, false];
    [said, rounds, counted] = [EMPTY, 0, NOTHING];
    open.clear();
    told.clear();
    resulted.clear();
    [taken, beside] = [[], []];
    show();
    return calls.clear;
  });

  /** Asks the agent, which begins a turn or goes on with the one that there is. */
  const send = Effect.fnUntraced(function* (run: Run, blocks: Content) {
    prompt += 1;
    const number = prompt;
    const heard = Deferred.makeUnsafe<void>();
    heardOf = heard;
    yield* run.ask("session/prompt", { sessionId: run.there, prompt: blocks }).pipe(
      Effect.result,
      Effect.map((answer) => {
        Deferred.doneUnsafe(heard, Effect.void);
        tell({ _tag: "Replied", prompt: number, said: answer });
      }),
      Effect.forkIn(scope),
    );
    isAtWork = true;
    // It counts from here on.
    counted = NOTHING;
    askedAt = clock.currentTimeMillisUnsafe();
    show();
  });
  /** Images of answers that go with the next prompt, and are read with the last of the answers. */
  let beside: Content = [];
  const takeBeside = (): Content => {
    const taking = beside;
    beside = [];
    return taking;
  };
  /** Gives the agent all that waits, as one prompt. */
  const give = Effect.fnUntraced(function* (run: Run) {
    const given = waiting;
    const isFirst = !isAtWork;
    const ids = given.map((message) => message.id);
    yield* throughOutages(rows.send(ids));
    yield* send(run, [...takeBeside(), ...(isFirst ? joined(seed, [...unsent, ...given]) : joined(undefined, given))]);
    yield* sink.record(
      ids.map((messageId): EngineEvent => ({ _tag: "Taken", messageId, nativeId: messageName(messageId) })),
    );
    if (isFirst) {
      [seed, unsent] = [undefined, []];
    }
    [waiting, taken] = [[], [...taken, ...ids]];
  });

  /** Nobody could give the agent what it was to do. It stays here, and goes with the next message. */
  const failAll = Effect.fnUntraced(function* (why: Ending) {
    if (waiting.length > 0) {
      const ids = waiting.map((message) => message.id);
      yield* sink.record([
        ...ids.map((messageId): EngineEvent => ({ _tag: "Taken", messageId, nativeId: messageName(messageId) })),
        why,
      ]);
      yield* throughOutages(rows.fail(ids));
      [unsent, waiting] = [[...unsent, ...waiting], []];
    }
    yield* turnOver;
    yield* rest;
  });

  const startRun = Effect.fnUntraced(function* (instructions: string | undefined) {
    const own = yield* Scope.fork(scope);
    if (harness === undefined) {
      return yield* new Unreached({ reason: "The account is gone. Choose another model." });
    }
    const run = yield* openRun({
      harness,
      session: native,
      there,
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
    const sent = waiting.filter(({ isSent }) => isSent === true);
    // It has them as the last ones, or not at all.
    const tail = texts.slice(-Math.max(sent.length, 1)).join("\n");
    const found = sent.filter(({ content }) => tail.includes(textIn(content)));
    if (found.length > 0) {
      waiting = waiting.filter((message) => !found.includes(message));
      yield* throughOutages(rows.done(found.map((message) => message.id)));
      [seed, unsent] = [undefined, []];
    }
    return found.map((message) => message.id);
  });
  const setRun = Effect.fnUntraced(function* (run: Run, own: Scope.Closeable) {
    [program, runScope, equipped] = [run, own, "no"];
    if (toldOf !== offered) {
      toldOf = offered;
      yield* run.change;
    }
    if (there === undefined) {
      there = run.there;
      yield* throughOutages(rows.named(run.there));
    }
  });

  const equip = Effect.fnUntraced(function* (run: Run) {
    if (equipped === "no" && runScope !== undefined) {
      equipped = "soon";
      const of = offered;
      show();
      yield* run.hasTools.pipe(
        Effect.map((hasTools) => {
          tell({ _tag: "Equipped", run, of, hasTools });
        }),
        Effect.forkIn(runScope),
      );
    }
  });
  const look = Effect.gen(function* () {
    if (settings === undefined || waiting.length === 0 || isAtWork) {
      return yield* rest;
    }
    const { instructions } = settings;
    if (program._tag === "Running" && instructed !== instructions) {
      // It reads them only as it starts.
      yield* closeRun;
    }
    if (program._tag === "None") {
      [instructed, toldOf] = [instructions, offered];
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
        Effect.ignoreCause,
        Effect.forkIn(scope),
      );
      program = { _tag: "Starting", fiber };
      return undefined;
    }
    if (program._tag === "Running" && equipped !== "yes") {
      return yield* equip(program);
    }
    if (program._tag === "Running") {
      const run = program;
      const chosen = yield* Effect.result(run.choose(settings));
      if (Result.isFailure(chosen)) {
        return yield* failAll({
          _tag: "Ended",
          state: "failed",
          reason: `Antigravity does not take this model. ${chosen.failure.message}`,
        });
      }
      yield* give(run);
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
    const mine = waiting.map((message) => message.id);
    waiting = [];
    show();
    yield* giveBack(mine);
    if (program._tag === "Starting") {
      yield* Fiber.interrupt(program.fiber);
      program = { _tag: "None" };
    }
    if (program._tag !== "Running" || !isAtWork) {
      return yield* rest;
    }
    isStopping = true;
    yield* cancel(program);
    const number = prompt;
    return yield* Effect.sleep(TIME_TO_STOP).pipe(
      Effect.map(() => {
        tell({ _tag: "StopLate", prompt: number });
      }),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  });

  const updated = Effect.fnUntraced(function* (update: Update) {
    if (!isAtWork) {
      return;
    }
    switch (update.sessionUpdate) {
      case "usage_update": {
        const now = update._meta?.antigravity?.turnUsage;
        context = update.used;
        if (now === undefined || settings === undefined) {
          return;
        }
        const used = since(counted, now);
        counted = now;
        owed = plus(owed ?? NO_USAGE, used);
        yield* sink.measured({
          _tag: "ModelCall",
          model: settings.model.id,
          from: askedAt,
          to: Math.max(askedAt, clock.currentTimeMillisUnsafe()),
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
          trouble = wrong;
          return;
        }
        if (isBehind) {
          return;
        }
        const isNext = said.calls.length > 0 || (said.text !== "" && said.id !== messageId);
        yield* isNext ? flush : Effect.void;
        said =
          sessionUpdate === "agent_message_chunk"
            ? { ...said, id: messageId ?? said.id, text: said.text + words }
            : { ...said, id: said.id ?? messageId, thinking: said.thinking + words };
        show();
        return;
      }
      case "tool_call":
      case "tool_call_update": {
        const { toolCallId: callId, name = "", rawInput = {}, status } = update;
        if (isBehind) {
          return;
        }
        if (!open.has(callId) && update.sessionUpdate === "tool_call") {
          const call = { id: callId, name: ownName(name), input: ownInput(rawInput) };
          open.set(callId, call);
          said = { ...said, calls: [...said.calls, call] };
          yield* beginCalls;
        }
        if (status !== "completed" && status !== "failed") {
          return;
        }
        const call = open.get(callId);
        open.delete(callId);
        const isAnswered = isOwn(name) && resulted.has(callId);
        if (call !== undefined && !isAnswered) {
          // Refused, stopped, or one of its own.
          yield* flush;
          yield* recordResult(
            callId,
            call.name,
            { output: { text: isStopping ? "" : outputIn(update) }, isError: status === "failed" },
            isStopping,
          );
        }
        yield* calls.over(callId);
        if (last === callId && program._tag === "Running") {
          isBehind = true;
          yield* cancel(program);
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
    resulted.add(callId);
    calls.running.delete(callId);
    show();
    const { answered: shown, message } = withoutLarge(name, result);
    beside = [...beside, ...message];
    const { maxSteps = null } = settings ?? {};
    if (result.output.endsTurn === true) {
      outcome ??= { _tag: "Ended", state: "done" };
    }
    if (calls.running.size === 0) {
      if (maxSteps !== null && rounds >= maxSteps) {
        outcome ??= { _tag: "Ended", state: "failed", reason: "The agent took too many steps." };
      }
      if (outcome !== undefined || hasOthers) {
        last = callId;
        isToGoOn = outcome === undefined;
      } else if ((waiting.length > 0 || beside.length > 0) && program._tag === "Running") {
        // It reads a message with the result of the call that runs. So it has to have it before that.
        const before = heardOf;
        yield* waiting.length > 0 ? give(program) : send(program, takeBeside());
        yield* Effect.timeoutOption(Deferred.await(before), TIME_TO_HEAR);
      }
    }
    askedAt = clock.currentTimeMillisUnsafe();
    calls.answer(callId, shown);
  });

  const endedAs = (reply: Reply["said"], host: string): Ending => {
    if (outcome !== undefined && last !== undefined) {
      return outcome;
    }
    if (Result.isFailure(reply)) {
      return failed(`Antigravity broke off. ${reply.failure.message}`);
    }
    const reason = Option.match(decodeReply(reply.success), {
      onNone: () => "",
      onSome: ({ stopReason }) => stopReason,
    });
    if (isStopping && reason === "cancelled") {
      return { _tag: "Ended", state: "stopped", failureKind: "cancelled" };
    }
    if (trouble !== undefined) {
      return { _tag: "Ended", state: "failed", ...failureOf(trouble, host, clock.currentTimeMillisUnsafe()) };
    }
    switch (reason) {
      case "end_turn":
        return { _tag: "Ended", state: "done" };
      case "max_tokens":
        return failed("The answer was longer than the model may give.");
      case "refusal":
        return failed("The model refused to answer.");
      default:
        return failed("The agent stopped before it was done.");
    }
  };
  const replied = Effect.fnUntraced(function* ({ prompt: number, said: reply }: Reply) {
    if (number !== prompt || program._tag !== "Running" || !isAtWork) {
      return undefined;
    }
    // A process that is gone says that itself.
    if (Result.isFailure(reply) && reply.failure.code === undefined) {
      return undefined;
    }
    if (isToGoOn && !isStopping) {
      [last, isBehind, trouble] = [undefined, false, undefined];
      [hasOthers, isToGoOn] = [false, false];
      return yield* waiting.length > 0
        ? give(program)
        : send(program, [...takeBeside(), { type: "text", text: OTHER_TOOLS }]);
    }
    yield* flush;
    for (const [callId, { name }] of open) {
      yield* resulted.has(callId)
        ? Effect.void
        : recordResult(callId, name, { output: { text: "" }, isError: true }, true);
    }
    const ended = endedAs(reply, program.host);
    yield* sink.record([{ ...ended, ...paid() }]);
    yield* throughOutages(rows.done(taken));
    yield* turnOver;
    yield* rest;
    return yield* look;
  });

  const act = Effect.fnUntraced(function* (step: Step) {
    switch (step._tag) {
      case "Look":
        return yield* look;
      case "Show":
        isToShow = false;
        return yield* sink.live({
          partial:
            said.text === "" && said.thinking === ""
              ? null
              : { _tag: "Assistant", text: said.text, thinking: said.thinking, toolCalls: [], error: null },
          tools: [...calls.running].map(([callId, name]) => ({ callId: CallId.make(callId), name })),
          ...(isStarting() ? { isStarting: true } : {}),
        });
      case "Started":
        yield* setRun(step.run, step.scope);
        yield* settleSent(step.run);
        return yield* look;
      case "Unreached":
        program = { _tag: "None" };
        if (step.why._tag === "ConversationGone") {
          yield* rows.forget;
          return yield* breakWith("open", step.why);
        }
        return yield* failAll(failedBy(step.why));
      case "Equipped": {
        if (program !== step.run) {
          return undefined;
        }
        if (step.hasTools) {
          // There may be others since.
          equipped = step.of === offered ? "yes" : "no";
          isSecond = false;
          return yield* look;
        }
        const { host } = step.run;
        const isLast = isSecond;
        isSecond = !isLast && waiting.length > 0;
        yield* closeRun;
        return yield* isLast ? failAll(failedBy(new Unreached({ reason: withoutTools("Antigravity", host) }))) : look;
      }
      case "Gone":
        if (program !== step.run) {
          return undefined;
        }
        yield* closeRun;
        return isAtWork
          ? yield* breakWith("run", new Error(step.said === "" ? "Antigravity has ended." : step.said))
          : undefined;
      case "Updated":
        return yield* updated(step.update);
      case "Replied":
        return yield* replied(step);
      case "Asked":
        calls.add(step.ask);
        return yield* beginCalls;
      case "Dropped":
        return yield* calls.drop(step.ask);
      case "Answered":
        return yield* answered(step.callId, step.answered);
      case "Stop":
        yield* stop;
        return Deferred.doneUnsafe(step.done, Effect.void);
      case "StopLate":
        if (isStopping && isAtWork && step.prompt === prompt) {
          yield* flush;
          yield* sink.record([{ _tag: "Ended", state: "stopped", failureKind: "cancelled", ...paid() }]);
          yield* throughOutages(rows.done(taken));
          // Its process goes with it.
          yield* closeRun;
          yield* turnOver;
          yield* rest;
        }
        return undefined;
    }
  });

  let held: ReadonlyArray<string> = unsure.items;
  if (there !== undefined && unsure.items.length + unsure.messages.length > 0) {
    const opened = yield* Effect.result(startRun(undefined));
    if (Result.isSuccess(opened)) {
      const { run, scope: own } = opened.success;
      yield* setRun(run, own);
      const found = yield* settleSent(run);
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
    Effect.tapCause((cause) => (isOver ? Effect.void : breakWith("work", cause))),
    Effect.ignoreCause,
    Effect.forkScoped,
  );
  // Closed after this: whatever runs knows by then that it is no stop.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      isOver = true;
    }),
  );

  const engineSession: EngineSession = {
    held: new Set([...unsure.messages.filter((one) => has.has(one)), ...held]),
    configure: Effect.fnUntraced(function* (given: SessionSettings) {
      const wanted = Struct.omit(given, ["managesRetries"]);
      if (settings !== undefined && Equal.equals(settings, wanted)) {
        return "now";
      }
      const keeper = yield* keeperOf(wanted);
      if (settings !== undefined && (isAtWork || waiting.length > 0)) {
        return "later";
      }
      if (keeper !== harness) {
        if (there !== undefined) {
          return "later";
        }
        yield* rows.livesIn(keeper);
        harness = keeper;
        yield* closeRun;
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
      hasOthers = isAtWork;
      if (program._tag === "Running") {
        [toldOf, equipped] = [wanted, "no"];
        yield* program.change;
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
      waiting = [...waiting, message];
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
