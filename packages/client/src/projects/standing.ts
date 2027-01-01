import type { Thread } from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";

import { awaitsWords, LISTENING_WORDS } from "#/projects/markWords.ts";
import type { Mark } from "#/projects/threadList.ts";

/** The most pressing one first. */
const STATES = [
  "needsYou",
  "failedWorking",
  "failed",
  "working",
  "waiting",
  "stopped",
  "listening",
  "finished",
  "idle",
] as const;
export type State = (typeof STATES)[number];

interface Known {
  readonly mark?: Mark | undefined;
  readonly result?: Thread["result"];
  readonly unread?: boolean;
  readonly awaited?: ReadonlyArray<WaitsFor>;
  /** Whether events may wake it, and all of them can be heard of now. */
  readonly listening?: "hears" | "cannot" | undefined;
  /** Whether something wakes it again and again. */
  readonly repeats?: boolean;
  /** Whether it has come back from being snoozed. */
  readonly isBack?: boolean;
  /** Whether a subagent below it is still running. */
  readonly worksBelow?: boolean;
}

/** How something stands, with what says so. */
export interface Stand extends Known {
  readonly state: State;
}

function stateOf({ mark, result, listening, worksBelow, awaited, repeats }: Known): State {
  if (mark === "needsYou" || listening === "cannot" || result === "blocked") {
    return "needsYou";
  }
  if (mark === "failedRunning" || mark === "failed" || mark === "hasFailed") {
    return worksBelow || mark === "failedRunning" ? "failedWorking" : "failed";
  }
  if (mark === "running" || worksBelow) {
    return "working";
  }
  if (result === "stopped") {
    return "stopped";
  }
  if (mark === "awaits" || awaited?.length) {
    return "waiting";
  }
  if (result === "done") {
    return "finished";
  }
  return listening === "hears" || repeats ? "listening" : "idle";
}

export function standOf(known: Known): Stand | undefined {
  const state = stateOf(known);
  const unread = known.unread ?? known.mark === "unread";
  return state === "idle" && !unread && !known.isBack ? undefined : { ...known, state, unread };
}

export function firstToSay(stands: ReadonlyArray<Stand | undefined>): Stand | undefined {
  const first = STATES.map((state) => stands.find((stand) => stand?.state === state)).find(
    (stand) => stand !== undefined,
  );
  return first && { ...first, unread: stands.some((one) => one?.unread), isBack: stands.some((one) => one?.isBack) };
}

/** Whether a person would want to look there now. */
export const isPressing = (stand: Stand | undefined): boolean =>
  stand?.state === "needsYou" || stand?.unread === true || stand?.isBack === true;

/** Whether a thread's own turn failed while a subagent below it is still running. */
export const isFailedWorking = (stand: Stand | undefined): boolean => stand?.state === "failedWorking";

/** What can still be said before the server confirms that agents are still at work. */
export const whileUnsure = (stand: Stand | undefined): Stand | undefined =>
  stand?.state === "working"
    ? undefined
    : stand?.state === "failedWorking"
      ? { ...stand, state: "failed", worksBelow: false }
      : stand;

/** What the sign says to whoever points at it. */
export function standWords(stand: Stand, now: number): string {
  const { state, awaited = [], listening, result } = stand;
  switch (state) {
    case "needsYou":
      return listening === "cannot"
        ? `Needs you: ${LISTENING_WORDS.cannot.toLowerCase()}`
        : result === "blocked"
          ? "Needs you: blocked"
          : "Needs you";
    case "finished":
      return listening === "hears" ? "Finished, listening for events" : "Finished";
    case "failedWorking":
      return "The last turn failed, subagent still working";
    case "failed":
      return "The last turn failed";
    case "working":
      return "Working";
    case "waiting":
      return awaited.length > 0 ? awaitsWords(awaited, now) : "Waiting";
    case "stopped":
      return "Stopped";
    case "listening":
      return listening === "hears" ? LISTENING_WORDS.hears : "Something is planned";
    case "idle":
      return stand.isBack ? "Back from snooze" : "Unread";
  }
}
