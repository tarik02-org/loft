import { factsOf } from "@loft/domain/ToolFacts";
import type { EngineEvent, LateResult, OpenOptions, SessionSettings } from "@loft/engine/Engine";
import type { Answered } from "@loft/engine/Tool";
import type { Ask, HarnessCalls } from "@loft/plugin/server/HarnessCalls";
import type * as Clock from "effect/Clock";
import type * as Deferred from "effect/Deferred";
import type * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import type * as Latch from "effect/Latch";
import type * as Result from "effect/Result";
import type * as Scope from "effect/Scope";

import type { Unreached } from "./HostServers.ts";
import type { KeptMessage, makeSessionRows } from "./SessionRows.ts";
import type { ApiFailed, Event, Message } from "./api.ts";
import { failureOf } from "./failures.ts";
import { resultName } from "./messages.ts";
import type { TurnEnd } from "./messages.ts";
import type { OpenRun, Run } from "./run.ts";

/** How long OpenCode gets to end what a person stops. */
export const TIME_TO_STOP = "10 seconds";
/** It hears of a message. */
export const TIME_TO_HEAR = "5 seconds";
/** So many times it tries a service that does not answer, and nobody waits any more. */
export const MOST_TRIES = 5;
/** Nor for one that says itself that it takes longer, in milliseconds. */
export const LONGEST_WAIT = 60_000;
/** For so long a host may be away while the agent works, in milliseconds. */
export const LONGEST_AWAY = 60_000;
/** Some of what happens is told a moment before it is in the messages. */
export const SOON = "200 millis";
export const AWAY = "2 seconds";

export type Delay = typeof SOON | typeof AWAY | typeof TIME_TO_STOP;

export type Ended = Extract<EngineEvent, { readonly _tag: "Ended" }>;
/** Why Loft ends a turn that would go on, and what it came to. */
export type Ending = Omit<Ended, "used">;

export type Step =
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

export type Program =
  | { readonly _tag: "None" }
  | { readonly _tag: "Starting"; readonly fiber: Fiber.Fiber<void> }
  | Run;

export interface SessionOptions extends OpenOptions {
  /** The account that offers the model; nothing if none does. */
  readonly keeperOf: (settings: SessionSettings) => Effect.Effect<string | undefined>;
  readonly openRun: OpenRun;
}

export interface SessionState {
  harness: string | undefined;
  there: string | undefined;
  seed: string | undefined;
  settled: string | undefined;
  settings: SessionSettings | undefined;
  offered: OpenOptions["toolsets"];
  toldOf: OpenOptions["toolsets"];
  program: Program;
  /** Gets it ready for the next turn, beside all else that happens: a slow host needs minutes for that. */
  preparing: Fiber.Fiber<void> | undefined;
  /** Whether what goes on there is Loft's. After a restart of Loft that is so once Loft goes on with it. */
  isOurs: boolean;
  /** Whether the agent has read a message, and the end of that turn is not told. */
  isAtWork: boolean;
  isStopping: boolean;
  isOver: boolean;
  ending: Ending | undefined;
  /** What the turn is to end as, once no call runs, and the call behind which that is so. */
  outcome: Ending | undefined;
  last: string | undefined;
  awaySince: number | undefined;
  /** Answers with calls in this turn. */
  readonly rounds: Set<string>;
  /** What Loft was told of this session in this process, by name. */
  readonly told: Set<string>;
  readonly measured: Set<string>;
  /** The answer that comes in. */
  partial: { readonly of: string; readonly text: string; readonly thinking: string };
  /** What came after the last end. */
  news: ReadonlyArray<Message>;
  isShownSummingUp: boolean;
  /** Loft's names of messages, by those that OpenCode has for them. */
  readonly messageIds: Map<string, string>;
  /** Loft has handed them over, and counts on it that the agent gets them. */
  waiting: ReadonlyArray<KeptMessage>;
  /** Those whose turn failed before anybody could give them to the agent. It gets them with the next one. */
  unsent: ReadonlyArray<KeptMessage>;
  /** OpenCode has them, and the agent has not read them. By OpenCode's names. */
  readonly sent: Map<string, KeptMessage>;
  isToWake: boolean;
  readonly reached: Map<string, Deferred.Deferred<void>>;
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
  readonly openRun: OpenRun;
  readonly listed: () => ReturnType<Parameters<OpenRun>[0]["listed"]>;
  readonly tell: (step: Step) => void;
  readonly later: (step: Step, time: Delay) => Effect.Effect<void>;
  readonly show: () => void;
  readonly breakWith: (operation: string, cause: unknown) => Effect.Effect<void>;
}

/** What nobody could give the agent before is part of what it is given now. */
export const joined = (seed: string | undefined, messages: ReadonlyArray<KeptMessage>) => ({
  text: [...(seed === undefined ? [] : [seed]), ...messages.map(({ content }) => content.text)].join("\n\n"),
  files: messages.flatMap(({ content }) => content.files.map((file) => ({ ...file }))),
});

export const failedBy = ({ reason }: Unreached): Ending => ({
  _tag: "Ended",
  state: "failed",
  reason,
  failureKind: "transient",
  isUnable: true,
});

export const resultItem = ({ callId, name, output, isError }: LateResult): EngineEvent => ({
  _tag: "Item",
  nativeId: resultName(callId),
  content: { _tag: "ToolResult", callId, name, text: output.text, ...factsOf(output), isError },
});

export const isStarting = (state: SessionState): boolean =>
  state.program._tag === "Starting" || state.preparing !== undefined;

/** Its agent does nothing else meanwhile. */
export const isSummingUp = (news: ReadonlyArray<Message>): boolean =>
  news.some((message) => message.type === "compaction" && "status" in message && message.status === "running");

export const endedAs = (
  state: Pick<SessionState, "ending" | "last" | "outcome" | "isStopping">,
  end: TurnEnd,
  host: string,
  now: number,
): Ending => {
  // Its model may have been quicker than Loft.
  const own = state.ending ?? (state.last === undefined ? undefined : state.outcome);
  if (own !== undefined) {
    return own;
  }
  if (end.outcome === "succeeded") {
    return { _tag: "Ended", state: "done" };
  }

  return end.outcome === "interrupted" && state.isStopping
    ? { _tag: "Ended", state: "stopped", failureKind: "cancelled" }
    : { _tag: "Ended", state: "failed", ...failureOf(end.trouble, host, now) };
};
