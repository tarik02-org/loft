import { EngineFailed } from "@loft/engine/Engine";
import type { EngineEvent, SessionSettings } from "@loft/engine/Engine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";

import type { ReadySummary } from "./copyRun.ts";
import type { Run } from "./openRun.ts";

/** Whether the agent answers: with `goesOn`, a program is to go on by itself with what an earlier one left. */
type Turn = "none" | "open" | "goesOn";

type ProgramState =
  | { readonly _tag: "None" }
  | { readonly _tag: "Starting"; readonly fiber: Fiber.Fiber<void> }
  | { readonly _tag: "Running"; readonly run: Run };
export const NO_PROGRAM: ProgramState = { _tag: "None" };

/** A summary that a person asked for, until its end is told. */
export interface Compaction {
  readonly done: Deferred.Deferred<void, EngineFailed>;
  isAsked: boolean;
  /** What the person wants kept, in their words. */
  keep?: string;
  /** What came of it, before the program says that it is done. */
  summary?: Extract<EngineEvent, { readonly _tag: "Compacted" }>;
}

type Ahead =
  | { readonly _tag: "Making"; readonly fiber: Fiber.Fiber<void> }
  /** `context`: how large the conversation was as it was begun. */
  | { readonly _tag: "Ready"; readonly summary: ReadySummary; readonly context: number }
  /** It did not become one, and is not tried again before the conversation is summed up. */
  | { readonly _tag: "Failed" };

/** How a session is. Only its queue changes it, but for what a caller has to be answered at once. */
export interface SessionState {
  settings: SessionSettings | undefined;
  /** The program that somebody signed in to which has the session; nothing if Loft has it. */
  harness: string | undefined;
  /** What was changed since the program started, which needs another one. */
  isOutdated: boolean;
  program: ProgramState;
  turn: Turn;
  /** Whether anything of the conversation is written, which a program takes up. */
  hasBegun: boolean;
  /** A person ends the turn. */
  isStopping: boolean;
  /** Loft ends it, as the program would try for hours. */
  hasGivenUp: boolean;
  compaction: Compaction | undefined;
  /** How large the conversation is for the model, as far as it said. */
  context: number;
  /** A summary that is made beside the conversation, or waits for its place there. */
  ahead: Ahead | undefined;
  /** It begins no further step. */
  isPaused: boolean;
  /** It has come to rest for that, and may be closed at any moment. */
  isAtRest: boolean;
  /** A model answers now. */
  isAnswering: boolean;
  /** The program sums the conversation up, and does nothing else meanwhile. */
  isSummingUp: boolean;
  /** It closes, or is broken. */
  isOver: boolean;
}

export const makeSessionState = (hasBegun: boolean, harness: string | undefined): SessionState => ({
  harness,
  settings: undefined,
  isOutdated: false,
  program: NO_PROGRAM,
  turn: "none",
  hasBegun,
  isStopping: false,
  hasGivenUp: false,
  compaction: undefined,
  context: 0,
  ahead: undefined,
  isPaused: false,
  isAtRest: false,
  isAnswering: false,
  isSummingUp: false,
  isOver: false,
});

export const runningOf = ({ program }: Pick<SessionState, "program">): Run | undefined =>
  program._tag === "Running" ? program.run : undefined;

/** Messages on their way: with the program, which has not taken them yet, and with nobody. */
interface Mail {
  readonly hasGiven: () => boolean;
  readonly hasWaiting: () => boolean;
}

export const isWorking = ({ turn, compaction }: Pick<SessionState, "turn" | "compaction">, mail: Mail): boolean =>
  turn !== "none" || compaction !== undefined || mail.hasGiven();
export const isBusy = (state: Pick<SessionState, "turn" | "compaction">, mail: Mail): boolean =>
  isWorking(state, mail) || mail.hasWaiting();

interface Looked extends Pick<SessionState, "settings" | "isOutdated" | "turn" | "compaction"> {
  readonly program: Pick<ProgramState, "_tag">;
}
/** What there is to do now: a program that is outdated goes on with its turn, and with what it was given. */
export const nextOf = (state: Looked, mail: Mail): "nothing" | "start" | "startAnother" | "give" => {
  if (state.settings === undefined || !isBusy(state, mail) || state.program._tag === "Starting") {
    return "nothing";
  }
  if (state.program._tag === "None") {
    return "start";
  }
  return state.isOutdated && state.turn === "none" && !mail.hasGiven() ? "startAnother" : "give";
};

/** Whether a summary can be asked for now, which was not yet: between turns, and after what was written before. */
export const isToCompact = ({ compaction, turn }: Pick<SessionState, "compaction" | "turn">, mail: Mail): boolean =>
  compaction?.isAsked === false && turn === "none" && !mail.hasGiven();

/** Ends the summary that was asked for, for all who wait for it. */
export const endCompaction = (
  state: Pick<SessionState, "compaction">,
  how: Effect.Effect<void, EngineFailed>,
): void => {
  if (state.compaction !== undefined) {
    Deferred.doneUnsafe(state.compaction.done, how);
    state.compaction = undefined;
  }
};
export const failCompaction = (state: Pick<SessionState, "compaction">, why: string): void => {
  endCompaction(state, Effect.fail(new EngineFailed({ operation: "compact", cause: new Error(why) })));
};
