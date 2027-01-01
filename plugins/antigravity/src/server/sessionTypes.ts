import { CallId } from "@loft/domain/CallId";
import type { Usage } from "@loft/domain/Engine";
import type * as Thread from "@loft/domain/Thread";
import { factsOf } from "@loft/domain/ToolFacts";
import type { EngineEvent, OpenOptions, SessionSettings } from "@loft/engine/Engine";
import type { Answered } from "@loft/engine/Tool";
import type { Ask, HarnessCalls, RunningCall } from "@loft/plugin/server/HarnessCalls";
import * as JsonText from "@loft/utils/JsonText";
import type * as Clock from "effect/Clock";
import type * as Deferred from "effect/Deferred";
import type * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import type * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import type { AcpFailed, Unreached } from "./AcpProgram.ts";
import type { Content, KeptMessage, makeSessionRows } from "./SessionRows.ts";
import { failureOf } from "./failures.ts";
import type { makeLongAnswers } from "./longAnswers.ts";
import type { ConversationGone, OpenRun, Run } from "./run.ts";
import { resultName } from "./updates.ts";
import type { CallUpdate, TurnUsage, Update } from "./updates.ts";

/** How long it gets to end what a person stops. */
export const TIME_TO_STOP = "10 seconds";
/** It hears of a message. */
export const TIME_TO_HEAR = "5 seconds";

export type Ended = Extract<EngineEvent, { readonly _tag: "Ended" }>;
/** Why Loft ends a turn that would go on, and what it came to. */
export type Ending = Omit<Ended, "used">;

/** What a prompt came to. It is answered as the turn ends, or as the next prompt comes into the same turn. */
export interface Reply {
  readonly prompt: number;
  readonly said: Result.Result<unknown, AcpFailed>;
}

export type Step =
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

export type Program =
  | { readonly _tag: "None" }
  | { readonly _tag: "Starting"; readonly fiber: Fiber.Fiber<void> }
  | Run;

export interface SessionOptions extends OpenOptions {
  /** The account that offers the model; nothing if none does. */
  readonly keeperOf: (settings: SessionSettings) => Effect.Effect<string | undefined>;
  readonly openRun: OpenRun;
}

/** What the agent says in one step, until Loft is told of it. */
export interface Said {
  /** That of its text. */
  readonly id: string | undefined;
  readonly text: string;
  readonly thinking: string;
  readonly calls: ReadonlyArray<RunningCall & { readonly input: Thread.ToolCall["arguments"] }>;
}

export interface SessionState {
  harness: string | undefined;
  there: string | undefined;
  seed: string | undefined;
  settings: SessionSettings | undefined;
  offered: OpenOptions["toolsets"];
  program: Program;
  runScope: Scope.Closeable | undefined;
  /** What the process was started with. */
  instructed: string | undefined;
  toldOf: OpenOptions["toolsets"];
  /** Whether its agent has the tools that there are now. Before that no turn begins, as it would have none in all of it. */
  equipped: "no" | "soon" | "yes";
  /** One that never got them was closed for that, and this is the next. */
  isSecond: boolean;
  /** The last prompt, by its number, and whether its turn goes on. */
  prompt: number;
  isAtWork: boolean;
  isStopping: boolean;
  isOver: boolean;
  /** Done once the last prompt is answered. */
  heardOf: Deferred.Deferred<void>;
  /** What the turn is to end as, once no call runs, and the call behind which that is so. */
  outcome: Ending | undefined;
  last: string | undefined;
  /** That call is over: what the model still says is of no use. */
  isBehind: boolean;
  /** There are other tools than the agent knows in this turn, and whether it is stopped to go on with them. */
  hasOthers: boolean;
  isToGoOn: boolean;
  trouble: string | undefined;
  rounds: number;
  said: Said;
  /** Calls of this turn that are not over. */
  readonly open: Map<string, Said["calls"][number]>;
  /** Those that Loft was told of, and those of them whose result it was told of. */
  readonly told: Set<string>;
  readonly resulted: Set<string>;
  counted: TurnUsage;
  /** Tokens that Loft is not told of yet. */
  owed: Usage | undefined;
  context: number | undefined;
  askedAt: number;
  /** Loft has handed them over, and counts on it that the agent gets them. */
  waiting: ReadonlyArray<KeptMessage & { readonly isSent?: boolean }>;
  /** Those whose turn failed before anybody could give them to the agent. It gets them with the next one. */
  unsent: ReadonlyArray<KeptMessage>;
  /** Those of this turn. */
  taken: ReadonlyArray<string>;
  /** Images of answers that go with the next prompt, and are read with the last of the answers. */
  beside: Content;
}

export interface SessionContext {
  readonly state: SessionState;
  readonly native: string;
  readonly rows: Effect.Success<ReturnType<typeof makeSessionRows>>;
  readonly sink: OpenOptions["sink"];
  readonly scope: Scope.Scope;
  readonly clock: Clock.Clock;
  readonly idle: Latch.Latch;
  readonly calls: HarnessCalls;
  readonly long: ReturnType<typeof makeLongAnswers>;
  readonly openRun: OpenRun;
  readonly listed: () => ReturnType<Parameters<OpenRun>[0]["listed"]>;
  readonly tell: (step: Step) => void;
  readonly show: () => void;
  readonly breakWith: (operation: string, cause: unknown) => Effect.Effect<void>;
}

const decodeReply = Schema.decodeUnknownOption(Schema.Struct({ stopReason: Schema.String }));

export const NOTHING: TurnUsage = { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cachedWriteTokens: 0 };
export const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: null };
export const EMPTY: Said = { id: undefined, text: "", thinking: "", calls: [] };

/** What came since: it counts all of a turn. */
export const since = (before: TurnUsage, now: TurnUsage): Usage => ({
  input: now.inputTokens - before.inputTokens,
  output: now.outputTokens - before.outputTokens,
  cacheRead: now.cachedReadTokens - before.cachedReadTokens,
  cacheWrite: now.cachedWriteTokens - before.cachedWriteTokens,
  cost: null,
});

export const plus = (one: Usage, other: Usage): Usage => ({
  input: one.input + other.input,
  output: one.output + other.output,
  cacheRead: one.cacheRead + other.cacheRead,
  cacheWrite: one.cacheWrite + other.cacheWrite,
  cost: null,
});

/** It takes what begins with a slash for a command of its own, but not with a character before it that nobody sees. */
const plain = (text: string): string => (/^\s*\//.test(text) ? `\u200B${text}` : text);

export const textIn = (content: Content): string =>
  content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

/** What nobody could give the agent before is part of what it is given now. */
export const joined = (seed: string | undefined, messages: ReadonlyArray<KeptMessage>): Content => {
  const [first, ...others] = [
    ...(seed === undefined ? [] : [{ type: "text" as const, text: seed }]),
    ...messages.flatMap(({ content }) => content),
  ];

  return first === undefined ? [] : [first.type === "text" ? { ...first, text: plain(first.text) } : first, ...others];
};

export const outputIn = ({ rawOutput }: CallUpdate): string =>
  rawOutput === undefined || rawOutput === null
    ? ""
    : typeof rawOutput === "string"
      ? rawOutput
      : JsonText.of(rawOutput);

export const cancel = (run: Run) => run.tell("session/cancel", { sessionId: run.there });
export const failed = (reason: string): Ending => ({ _tag: "Ended", state: "failed", reason });
export const failedBy = ({ reason }: Unreached): Ending => ({
  _tag: "Ended",
  state: "failed",
  reason,
  failureKind: "transient",
  isUnable: true,
});

export const isStarting = (state: SessionState): boolean =>
  state.waiting.length > 0 && !state.isAtWork && (state.program._tag !== "Running" || state.equipped !== "yes");

export const resultEvent = (
  callId: string,
  name: string,
  { output, isError }: Answered,
  isCut = false,
): EngineEvent => ({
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
});

export const endedAs = (
  state: Pick<SessionState, "outcome" | "last" | "isStopping" | "trouble">,
  reply: Reply["said"],
  host: string,
  now: number,
): Ending => {
  if (state.outcome !== undefined && state.last !== undefined) {
    return state.outcome;
  }
  if (Result.isFailure(reply)) {
    return failed(`Antigravity broke off. ${reply.failure.message}`);
  }

  const reason = Option.match(decodeReply(reply.success), {
    onNone: () => "",
    onSome: ({ stopReason }) => stopReason,
  });

  if (state.isStopping && reason === "cancelled") {
    return { _tag: "Ended", state: "stopped", failureKind: "cancelled" };
  }
  if (state.trouble !== undefined) {
    return { _tag: "Ended", state: "failed", ...failureOf(state.trouble, host, now) };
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
